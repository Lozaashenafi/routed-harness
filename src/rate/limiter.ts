// Provider-level sliding-window rate limiter.
//
// `route()` is awaited by Pi before each provider request (model-runtime.js:
// `const route = await virtual.route(...)`), so `acquire()` can delay the call
// without losing it. Requests are never dropped.
//
// State is a JSON file of recent request timestamps per provider key. Harbor
// runs are separate containers, so routed_pi.py copies this file into the
// container before a run and copies it back after the run. That lets a new
// run respect timestamps from the previous run.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export interface RateLimiterOptions {
  maxRequests?: number;
  windowMs?: number;
  statePath?: string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_MAX_REQUESTS = 12;
const DEFAULT_WINDOW_MS = 60_000;
// A small margin avoids a request landing on the exact window edge.
const WAIT_BUFFER_MS = 250;

function isFinitePositive(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n > 0;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class ProviderRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly statePath?: string;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private state: Record<string, number[]> = {};
  private queue: Promise<unknown> = Promise.resolve();

  constructor(opts: RateLimiterOptions = {}) {
    this.maxRequests = isFinitePositive(opts.maxRequests)
      ? Math.floor(opts.maxRequests)
      : DEFAULT_MAX_REQUESTS;
    this.windowMs = isFinitePositive(opts.windowMs) ? opts.windowMs : DEFAULT_WINDOW_MS;
    this.statePath = opts.statePath;
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? defaultSleep;
    this.load();
  }

  get limits(): { maxRequests: number; windowMs: number } {
    return { maxRequests: this.maxRequests, windowMs: this.windowMs };
  }

  /** Wait for a free slot, then record the request. Returns the total wait. */
  acquire(key: string): Promise<number> {
    const run = this.queue.then(() => this.acquireUnlocked(key));
    this.queue = run.catch(() => "");
    return run;
  }

  private async acquireUnlocked(key: string): Promise<number> {
    let totalWait = 0;
    for (;;) {
      const now = this.now();
      const recent = (this.state[key] ?? []).filter((t) => now - t < this.windowMs);
      this.state[key] = recent;

      if (recent.length < this.maxRequests) {
        recent.push(now);
        this.save();
        return totalWait;
      }

      const oldest = recent[0];
      const wait = Math.max(1, oldest + this.windowMs + WAIT_BUFFER_MS - now);
      totalWait += wait;
      await this.sleep(wait);
    }
  }

  private load(): void {
    if (!this.statePath) return;
    try {
      const raw = JSON.parse(readFileSync(this.statePath, "utf8"));
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        const now = this.now();
        for (const [key, value] of Object.entries(raw)) {
          if (!Array.isArray(value)) continue;
          this.state[key] = value.filter(
            (t): t is number =>
              typeof t === "number" && Number.isFinite(t) && now - t < this.windowMs,
          );
        }
      }
    } catch {
      // Missing or corrupt state is not fatal: start with an empty window.
    }
  }

  private save(): void {
    if (!this.statePath) return;
    try {
      mkdirSync(dirname(this.statePath), { recursive: true });
      const tmp = `${this.statePath}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.state));
      renameSync(tmp, this.statePath);
    } catch {
      // A failed write must not block or lose a request.
    }
  }
}
