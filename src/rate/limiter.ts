// Provider-level sliding-window rate limiter.
//
// `route()` is awaited by Pi before each provider request (model-runtime.js:
// `const route = await virtual.route(...)`), so `acquire()` can delay the call
// without losing it. Requests are never dropped.
//
// Two limits apply to the same provider key:
//   1. request count per window (free tier is 15 requests/minute), and
//   2. input-token count per window (free tier is 250,000 input tokens/minute).
// The token limit is what actually binds a coding run: a few large prompts use
// the whole minute budget even when the request count looks low.
//
// State is a JSON file of recent request timestamps and token counts per
// provider key. Harbor runs are separate containers, so routed_pi.py copies
// this file into the container before a run and copies it back after the run.
// That lets a new run respect timestamps from the previous run.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export interface RateLimiterOptions {
  maxRequests?: number;
  windowMs?: number;
  /** Input-token budget per window. 0 or undefined disables the token limit. */
  maxTokensPerWindow?: number;
  /** Hard cap on input tokens for a single request. 0 disables the cap. */
  maxTokensPerRequest?: number;
  /** Window for the token budget. Defaults to `windowMs`. */
  tokenWindowMs?: number;
  statePath?: string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Called once when a limit cannot be persisted or enforced. */
  onWarning?: (message: string) => void;
}

interface TokenEntry {
  at: number;
  tokens: number;
}

interface LimiterState {
  version: 2;
  requests: Record<string, number[]>;
  tokens: Record<string, TokenEntry[]>;
}

const DEFAULT_MAX_REQUESTS = 12;
const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_MAX_TOKENS = 200_000;
const DEFAULT_TOKEN_WINDOW_MS = 60_000;
// Gemini 3.1 Flash-Lite accepts up to 1,048,576 input tokens per request.
const DEFAULT_MAX_TOKENS_PER_REQUEST = 1_048_576;
// A small margin avoids a request landing on the exact window edge.
const WAIT_BUFFER_MS = 250;
const STATE_VERSION = 2;

function isFinitePositive(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n > 0;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class ProviderRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly maxTokensPerWindow: number;
  private readonly maxTokensPerRequest: number;
  private readonly tokenWindowMs: number;
  private readonly statePath?: string;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly onWarning: (message: string) => void;
  private state: LimiterState = { version: STATE_VERSION, requests: {}, tokens: {} };
  private queue: Promise<unknown> = Promise.resolve();
  private warnedNoStatePath = false;

  constructor(opts: RateLimiterOptions = {}) {
    this.maxRequests = isFinitePositive(opts.maxRequests)
      ? Math.floor(opts.maxRequests)
      : DEFAULT_MAX_REQUESTS;
    this.windowMs = isFinitePositive(opts.windowMs) ? opts.windowMs : DEFAULT_WINDOW_MS;
    // An explicit 0 disables the token budget. Anything invalid falls back to
    // the conservative default so a typo cannot remove the protection.
    this.maxTokensPerWindow =
      opts.maxTokensPerWindow === 0
        ? 0
        : isFinitePositive(opts.maxTokensPerWindow)
          ? Math.floor(opts.maxTokensPerWindow)
          : DEFAULT_MAX_TOKENS;
    this.maxTokensPerRequest =
      opts.maxTokensPerRequest === 0
        ? 0
        : isFinitePositive(opts.maxTokensPerRequest)
          ? Math.floor(opts.maxTokensPerRequest)
          : DEFAULT_MAX_TOKENS_PER_REQUEST;
    this.tokenWindowMs = isFinitePositive(opts.tokenWindowMs)
      ? opts.tokenWindowMs
      : Math.max(DEFAULT_TOKEN_WINDOW_MS, this.windowMs);
    this.statePath = opts.statePath;
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? defaultSleep;
    this.onWarning =
      opts.onWarning ??
      ((message) => {
        console.error(`[rate-limiter] ${message}`);
      });
    this.load();
  }

  get limits(): {
    maxRequests: number;
    windowMs: number;
    maxTokensPerWindow: number;
    maxTokensPerRequest: number;
    tokenWindowMs: number;
  } {
    return {
      maxRequests: this.maxRequests,
      windowMs: this.windowMs,
      maxTokensPerWindow: this.maxTokensPerWindow,
      maxTokensPerRequest: this.maxTokensPerRequest,
      tokenWindowMs: this.tokenWindowMs,
    };
  }

  /**
   * Wait for a free slot, then record the request. Returns the total wait.
   * `estimatedTokens` is the prompt size for this request.
   */
  acquire(key: string, estimatedTokens = 0): Promise<number> {
    const run = this.queue.then(() => this.acquireUnlocked(key, estimatedTokens));
    this.queue = run.catch(() => "");
    return run;
  }

  /**
   * Replace the last estimate for `key` with the tokens the provider reported.
   * Keeps the shared budget close to the real usage.
   */
  reconcile(key: string, actualTokens: number): void {
    if (!isFinitePositive(actualTokens)) return;
    const entries = this.state.tokens[key] ?? [];
    if (entries.length === 0) return;
    const last = entries[entries.length - 1];
    // Never underestimate: the estimate is allowed to be larger.
    last.tokens = Math.max(last.tokens, Math.floor(actualTokens));
    this.save();
  }

  private async acquireUnlocked(key: string, estimatedTokens: number): Promise<number> {
    const wanted = isFinitePositive(estimatedTokens) ? Math.floor(estimatedTokens) : 0;
    if (
      this.maxTokensPerRequest > 0 &&
      wanted > this.maxTokensPerRequest
    ) {
      throw new Error(
        `request exceeds the maximum input tokens per request ` +
          `(${wanted} > ${this.maxTokensPerRequest}); it cannot be sent safely`,
      );
    }
    let totalWait = 0;
    for (;;) {
      const now = this.now();
      this.prune(key, now);

      const recent = this.state.requests[key] ?? [];
      const requestWait =
        recent.length < this.maxRequests
          ? 0
          : Math.max(1, recent[0] + this.windowMs + WAIT_BUFFER_MS - now);

      const tokenWait = this.tokenWaitMs(key, now, wanted);

      if (requestWait === 0 && tokenWait === 0) {
        (this.state.requests[key] ??= []).push(now);
        if (this.maxTokensPerWindow > 0 && wanted > 0) {
          (this.state.tokens[key] ??= []).push({
            at: now,
            // One huge prompt cannot exceed the whole window budget, otherwise
            // a single request would wait for a budget that never fits.
            tokens: Math.min(wanted, this.maxTokensPerWindow),
          });
        }
        this.save();
        return totalWait;
      }

      const wait = Math.max(requestWait, tokenWait, 1);
      totalWait += wait;
      await this.sleep(wait);
    }
  }

  /** Milliseconds until `estimatedTokens` fits in the token window. 0 = fits. */
  private tokenWaitMs(key: string, now: number, estimatedTokens: number): number {
    if (this.maxTokensPerWindow <= 0 || estimatedTokens <= 0) return 0;
    const entries = this.state.tokens[key] ?? [];
    const wanted = Math.min(estimatedTokens, this.maxTokensPerWindow);
    let used = entries.reduce((sum, entry) => sum + entry.tokens, 0);
    if (used + wanted <= this.maxTokensPerWindow) return 0;

    for (const entry of entries) {
      used -= entry.tokens;
      if (used + wanted <= this.maxTokensPerWindow) {
        return Math.max(1, entry.at + this.tokenWindowMs + WAIT_BUFFER_MS - now);
      }
    }
    // The window is empty, so the request fits on the next pass.
    return Math.max(1, WAIT_BUFFER_MS);
  }

  private prune(key: string, now: number): void {
    const requests = this.state.requests[key];
    if (requests) {
      this.state.requests[key] = requests.filter((t) => now - t < this.windowMs);
    }
    const tokens = this.state.tokens[key];
    if (tokens) {
      this.state.tokens[key] = tokens.filter((entry) => now - entry.at < this.tokenWindowMs);
    }
  }

  private load(): void {
    if (!this.statePath) {
      this.warnMissingStatePath();
      return;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(this.statePath, "utf8"));
    } catch {
      // Missing or corrupt state is not fatal: start with an empty window.
      return;
    }
    if (!raw || typeof raw !== "object") return;

    const now = this.now();
    if (Array.isArray(raw)) return;

    const record = raw as Record<string, unknown>;
    // Version 1 stored only request timestamps: { provider: number[] }.
    const isLegacy =
      record.version === undefined &&
      Object.values(record).every((value) => Array.isArray(value));
    const requestsSource = isLegacy
      ? (record as Record<string, number[]>)
      : ((record.requests as Record<string, number[]> | undefined) ?? {});
    const tokensSource = isLegacy
      ? {}
      : ((record.tokens as Record<string, TokenEntry[]> | undefined) ?? {});

    for (const [key, value] of Object.entries(requestsSource)) {
      if (!Array.isArray(value)) continue;
      this.state.requests[key] = value.filter(
        (t): t is number => typeof t === "number" && Number.isFinite(t) && now - t < this.windowMs,
      );
    }
    for (const [key, value] of Object.entries(tokensSource)) {
      if (!Array.isArray(value)) continue;
      this.state.tokens[key] = value.filter(
        (entry): entry is TokenEntry =>
          !!entry &&
          typeof entry === "object" &&
          typeof (entry as TokenEntry).at === "number" &&
          typeof (entry as TokenEntry).tokens === "number" &&
          now - (entry as TokenEntry).at < this.tokenWindowMs,
      );
    }
  }

  private save(): void {
    if (!this.statePath) {
      this.warnMissingStatePath();
      return;
    }
    try {
      mkdirSync(dirname(this.statePath), { recursive: true });
      const tmp = `${this.statePath}.tmp`;
      writeFileSync(tmp, JSON.stringify({ ...this.state, version: STATE_VERSION }));
      renameSync(tmp, this.statePath);
    } catch (err) {
      // A failed write must not block or lose a request, but it must be logged.
      this.onWarning(
        `could not write rate state to ${this.statePath}: ${(err as Error)?.message ?? err}`,
      );
    }
  }

  private warnMissingStatePath(): void {
    if (this.warnedNoStatePath) return;
    this.warnedNoStatePath = true;
    this.onWarning(
      "ROUTE_RATE_STATE_PATH is unset, so request history is not shared between runs",
    );
  }
}
