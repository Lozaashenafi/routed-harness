import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { loadPolicy } from "../src/policy/loader.ts";
import type { PolicyConfig } from "../src/policy/types.ts";
import { evaluatePolicy } from "../src/policy/evaluator.ts";
import { createEngine } from "../src/engines/registry.ts";
import { estimateSwitchCost } from "../src/cost/estimator.ts";
import { historyCompatibleWithTarget } from "../src/policy/history.ts";
import { ProviderRateLimiter } from "../src/rate/limiter.ts";
import { loadSecretsFromFile } from "../src/secrets/loader.ts";
import type { Signals } from "../src/engines/types.ts";

// Load provider keys from the 0600 secrets file before anything else. Values
// never travel through process arguments.
const _secretsResult = loadSecretsFromFile(process.env.ROUTE_SECRETS_PATH);
if (_secretsResult.loaded.length) {
  console.error(`[router] loaded secrets: ${_secretsResult.loaded.join(",")}`);
}
if (_secretsResult.error) {
  console.error(`[router] secrets: ${_secretsResult.error}`);
}

interface RouterState {
  disabled: boolean;
  pinnedModel: string | null;
  currentProvider: string | null;
  currentId: string | null;
  failedCommands: number;
  failedTests: number;
  repeatedEdits: number;
  lackOfProgress: boolean;
  complexity: number;
  costSoFar: number;
  cleanTurns: number;
  sensitivePathsTouched: boolean;
  turnsElapsed: number;
  lastTurnFailed: boolean;
  cacheCold: boolean;
  totalInput: number;
  totalOutput: number;
  totalCacheRead: number;
  totalCacheWrite: number;
  switchCount: number;
  modelMix: Record<string, number>;
  lastDecision?: {
    model: string;
    effort: string;
    ts: string;
    proposed?: string;
    appliedRules?: string[];
    engineReason?: string;
    changed?: boolean;
  };
}

function defaultState(): RouterState {
  return {
    disabled: false,
    pinnedModel: null,
    currentProvider: null,
    currentId: null,
    failedCommands: 0,
    failedTests: 0,
    repeatedEdits: 0,
    lackOfProgress: false,
    complexity: 0.5,
    costSoFar: 0,
    cleanTurns: 0,
    sensitivePathsTouched: false,
    turnsElapsed: 0,
    lastTurnFailed: false,
    cacheCold: false,
    totalInput: 0,
    totalOutput: 0,
    totalCacheRead: 0,
    totalCacheWrite: 0,
    switchCount: 0,
    modelMix: {},
  };
}

function splitModel(m: string): [string, string] {
  const i = m.indexOf("/");
  if (i < 0) return ["anthropic", m];
  return [m.slice(0, i), m.slice(i + 1)];
}

// Price a token mix at one model's rows. Used only for the receipt's
// "what if we had pinned the strong model" comparison; the run's actual cost
// always comes from Pi usage (state.costSoFar).
function costAtPrices(
  policy: PolicyConfig,
  model: string,
  tokens: { input: number; cacheRead: number; cacheWrite: number; output: number },
): number | null {
  const row = policy.prices[model];
  if (!row) return null;
  const write = row.cache_write_5m ?? row.input * 1.25;
  return (
    (tokens.input / 1e6) * row.input +
    (tokens.cacheRead / 1e6) * row.cache_read +
    (tokens.cacheWrite / 1e6) * write +
    (tokens.output / 1e6) * row.output
  );
}

// Conservative prompt-size estimate for the provider token budget. The
// provider quota counts input tokens per minute, not requests, so the limiter
// needs a size before the call. ~4 characters per token, rounded up.
function estimatePromptTokens(messages: unknown): number {
  let chars = 0;
  try {
    chars = JSON.stringify(messages ?? "").length;
  } catch {
    return 64_000;
  }
  return Math.max(1_000, Math.ceil(chars / 4) + 256);
}

export default function (pi: ExtensionAPI) {
  const policyPath = process.env.ROUTE_POLICY_PATH ?? "policy/route-policy.yaml";
  const policy = loadPolicy(policyPath);
  const engineName = (process.env.ROUTE_ENGINE as any) ?? policy.engine ?? "rule";
  const engine = createEngine(engineName);
  const tracePath = process.env.ROUTE_TRACE_PATH ?? join("traces", "decisions.jsonl");
  const rateLimitRpm = Number(process.env.ROUTE_RATE_LIMIT_RPM ?? "12");
  const rateLimitWindowMs = Number(process.env.ROUTE_RATE_WINDOW_MS ?? "60000");
  const rateTokenBudget = Number(process.env.ROUTE_RATE_TOKEN_BUDGET ?? "200000");
  const rateTokenWindowMs = Number(process.env.ROUTE_RATE_TOKEN_WINDOW_MS ?? "60000");
  const limiter = new ProviderRateLimiter({
    maxRequests: Number.isFinite(rateLimitRpm) && rateLimitRpm > 0 ? rateLimitRpm : 12,
    windowMs: Number.isFinite(rateLimitWindowMs) && rateLimitWindowMs > 0 ? rateLimitWindowMs : 60_000,
    maxTokensPerWindow:
      Number.isFinite(rateTokenBudget) && rateTokenBudget > 0 ? rateTokenBudget : 200_000,
    tokenWindowMs:
      Number.isFinite(rateTokenWindowMs) && rateTokenWindowMs > 0 ? rateTokenWindowMs : 60_000,
    statePath: process.env.ROUTE_RATE_STATE_PATH,
  });
  const limiterLimits = limiter.limits;

  let state: RouterState = defaultState();
  if (process.env.ROUTE_DISABLED === "1") {
    state.disabled = true;
    state.pinnedModel = process.env.ROUTE_PIN_MODEL ?? policy.models.strong;
  }

  function trace(obj: unknown) {
    try {
      mkdirSync(join(tracePath, ".."), { recursive: true });
    } catch {}
    appendFileSync(tracePath, JSON.stringify(obj) + "\n");
  }

  pi.on("session_start", async () => {
    console.error(`[router] loaded engine=${engine.name} policy=${policyPath}`);
    console.error(`[router] env anthropic=${!!process.env.ANTHROPIC_API_KEY} gemini=${!!process.env.GEMINI_API_KEY}`);
    console.error(
      `[router] rate state=${process.env.ROUTE_RATE_STATE_PATH ?? "<unset>"} ` +
        `rpm=${limiterLimits.maxRequests}/${limiterLimits.windowMs}ms ` +
        `tokens=${limiterLimits.maxTokensPerWindow}/${limiterLimits.tokenWindowMs}ms`,
    );
  });

  pi.on("tool_call", async (event: any) => {
    const inputStr = JSON.stringify(event?.input ?? {});
    if (event?.toolName === "edit" || event?.toolName === "write") {
      state.repeatedEdits += 1;
      if (/payments\/|auth\//.test(inputStr)) state.sensitivePathsTouched = true;
    }
  });

  pi.on("tool_result", async (event: any) => {
    if (event?.isError) {
      state.lastTurnFailed = true;
      if (event.toolName === "bash") state.failedCommands += 1;
      else state.failedTests += 1;
    }
  });

  pi.on("message_end", async (event: any) => {
    const msg = event?.message;
    if (msg?.role === "assistant" && msg?.usage) {
      const u = msg.usage;
      const cost = u?.cost?.total;
      if (typeof cost === "number") state.costSoFar += cost;
      if (typeof u?.input === "number") state.totalInput += u.input;
      if (typeof u?.output === "number") state.totalOutput += u.output;
      if (typeof u?.cacheRead === "number") state.totalCacheRead += u.cacheRead;
      if (typeof u?.cacheWrite === "number") state.totalCacheWrite += u.cacheWrite;
      // Replace the estimate with the provider's count so the shared token
      // budget tracks the real usage.
      if (state.currentProvider === "google") {
        const inputTokens =
          (typeof u?.input === "number" ? u.input : 0) +
          (typeof u?.cacheRead === "number" ? u.cacheRead : 0) +
          (typeof u?.cacheWrite === "number" ? u.cacheWrite : 0);
        limiter.reconcile("google", inputTokens);
      }
    }
  });

  pi.on("session_compact", async () => {
    state.cacheCold = true;
    console.error("[router] compaction: cache marked cold");
  });

  pi.registerVirtualModel({
    provider: "routed",
    id: "auto",
    name: "Routed Auto",
    thinkingLevels: ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
    async route(request: any, ctx: any) {
      if (request?.state && typeof request.state === "object") {
        state = { ...defaultState(), ...request.state };
      }

      // Disabled: pin one physical model, no routing. The Gemini rate limiter
      // still applies so Config B respects the same provider quota.
      if (state.disabled) {
        const pinned = state.pinnedModel ?? policy.models.strong;
        const [p, i] = splitModel(pinned);
        const m = ctx.modelRegistry.find(p, i);
        if (!m) throw new Error(`router: no model ${pinned}`);
        const estimatedTokens = p === "google" ? estimatePromptTokens(request?.messages) : 0;
        const rateLimitWaitMs =
          p === "google" ? await limiter.acquire(p, estimatedTokens) : 0;
        state.currentProvider = p;
        state.currentId = i;
        state.modelMix[pinned] = (state.modelMix[pinned] ?? 0) + 1;
        state.lastDecision = {
          model: pinned,
          effort: "medium",
          ts: new Date().toISOString(),
          proposed: pinned,
          appliedRules: [],
          engineReason: "pinned mode: routing is disabled",
          changed: false,
        };
        trace({
          ts: state.lastDecision.ts,
          reason: request?.reason,
          engine: "pinned",
          proposed: pinned,
          final: pinned,
          effort: "medium",
          appliedRules: [],
          changed: false,
          approved: true,
          initialRequest: !request?.previous?.model,
          historyAllowed: true,
          rateLimitWaitMs,
          estimatedTokens,
        });
        return { model: m, thinkingLevel: "medium" as any, state };
      }

      if (request?.reason === "user") {
        if (!state.lastTurnFailed && state.turnsElapsed > 0) {
          state.cleanTurns += 1;
        }
        state.lastTurnFailed = false;
        state.turnsElapsed += 1;
        state.sensitivePathsTouched = false;
        state.repeatedEdits = 0;
      }

      state.lackOfProgress =
        state.repeatedEdits >= policy.step_up_same_region_edits && state.failedTests > 0;

      const strong = policy.models.strong;
      const cheap = policy.models.cheap;

      // Resolve current model for policy (prefer previous physical model).
      let currentPolicyModel = strong;
      if (request?.previous?.model) {
        const pf = `${request.previous.model.provider}/${request.previous.model.id}`;
        if (pf === strong || pf === cheap) currentPolicyModel = pf;
      } else if (state.currentProvider && state.currentId) {
        const cf = `${state.currentProvider}/${state.currentId}`;
        if (cf === strong || cf === cheap) currentPolicyModel = cf;
      }

      const signals: Signals = {
        currentModel: currentPolicyModel,
        failedCommands: state.failedCommands,
        failedTests: state.failedTests,
        repeatedEdits: state.repeatedEdits,
        lackOfProgress: state.lackOfProgress,
        complexity: state.complexity,
        costSoFar: state.costSoFar,
        cleanTurns: state.cleanTurns,
        sensitivePathsTouched: state.sensitivePathsTouched,
        turnsElapsed: state.turnsElapsed,
      };

      const rec = engine.recommend(signals, { strong, cheap });

      const est = estimateSwitchCost({
        policy,
        currentModel: currentPolicyModel,
        proposedModel: rec.model,
        prefixTokens: 8000,
        cachedTokens: state.cacheCold ? 0 : 4000,
        outputTokens: 500,
        cacheWarm: !state.cacheCold,
      });

      const touchedPaths = state.sensitivePathsTouched ? ["payments/x"] : [];
      const decision = evaluatePolicy({
        policy,
        currentModel: currentPolicyModel,
        proposedModel: rec.model,
        reason: request?.reason,
        taskCostSoFar: state.costSoFar,
        touchedPaths,
        cleanTurns: state.cleanTurns,
        sameRegionEdits: state.repeatedEdits,
      });

      // Cross-provider history guard: Gemini cannot accept a latest assistant
      // turn of unsigned tool calls. Block the switch and keep the current
      // model. History is never edited or discarded.
      const isInitialRequest = !request?.previous?.model && !state.currentProvider;
      const historyCheck = historyCompatibleWithTarget(request?.messages, decision.finalModel);
      const appliedRules = [...decision.appliedRules];
      let finalModel = decision.finalModel;
      if (!historyCheck.allowed) {
        appliedRules.push("cross_provider_history");
        finalModel = currentPolicyModel;
      }

      const [prov, id] = splitModel(finalModel);
      const model = ctx.modelRegistry.find(prov, id);
      if (!model) throw new Error(`router: no model ${finalModel}`);

      // Provider-level rate limit: requests and input tokens per window.
      // Delays the call; never drops it.
      const estimatedTokens = prov === "google" ? estimatePromptTokens(request?.messages) : 0;
      const rateLimitWaitMs =
        prov === "google" ? await limiter.acquire(prov, estimatedTokens) : 0;

      const thinkingLevel =
        rec.effort === "high" ? "high" : rec.effort === "medium" ? "medium" : "low";

      const record = {
        ts: new Date().toISOString(),
        reason: request?.reason,
        engine: rec.engine,
        proposed: rec.model,
        final: finalModel,
        effort: thinkingLevel,
        engineOutput: { model: rec.model, effort: rec.effort, reason: rec.reason, confidence: rec.confidence },
        appliedRules,
        changed: isInitialRequest ? false : finalModel !== currentPolicyModel,
        approved: appliedRules.length === 0,
        initialRequest: isInitialRequest,
        historyAllowed: historyCheck.allowed,
        historyBlockedBy: historyCheck.blockedBy,
        historyUnsignedToolCalls: historyCheck.unsignedToolCalls,
        rateLimitWaitMs,
        estimatedTokens,
        estimatedStayCost: est.stay.cost,
        estimatedSwitchCost: est.switch.cost,
        estimatedDelta: est.delta,
        cacheAssumption: est.cacheAssumption,
        cacheWarm: est.cacheWarm,
        signals,
      };
      state.lastDecision = {
        model: finalModel,
        effort: thinkingLevel,
        ts: record.ts,
        proposed: rec.model,
        appliedRules,
        engineReason: rec.reason,
        changed: record.changed,
      };
      state.currentProvider = prov;
      state.currentId = id;
      if (!isInitialRequest && finalModel !== currentPolicyModel) state.switchCount += 1;
      state.modelMix[finalModel] = (state.modelMix[finalModel] ?? 0) + 1;
      trace(record);

      console.error(
        `[router] reason=${request?.reason} -> ${finalModel} effort=${thinkingLevel} rules=${appliedRules.join(",") || "none"}` +
          (rateLimitWaitMs > 0 ? ` rateWaitMs=${rateLimitWaitMs}` : ""),
      );

      return { model, thinkingLevel: thinkingLevel as any, state };
    },
  });

  function say(ctx: any, text: string) {
    if (ctx?.ui?.notify) ctx.ui.notify(text, "info");
    else console.error(text);
  }

  // Plain-language line for a policy rule. The rule names come straight from
  // the evaluator, so this list must stay in step with src/policy/evaluator.ts.
  function ruleSentence(rule: string): string {
    switch (rule) {
      case "model_not_allowed":
        return `The suggestion named a model that the policy does not allow, so I kept ${state.currentProvider}/${state.currentId}.`;
      case "cost_ceiling":
        return `This task has passed the $${policy.ceiling_usd} cost ceiling, so I moved to the cheap model and stay there.`;
      case "sensitive_path_floor":
        return `A protected path (${policy.floors.paths.join(" or ")}) was touched, so the strong model is required.`;
      case "step_up":
        return "The agent is editing the same area again, so I moved up to the strong model.";
      case "step_down_not_earned":
        return `The work looks routine but ${state.cleanTurns} clean turn(s) is below the required ${policy.step_down_clean_turns}, so I kept the strong model.`;
      case "transition_not_allowed":
        return "A switch in this direction is not allowed at this point in the turn, so I kept the current model.";
      case "cross_provider_history":
        return "The history holds tool calls that the cheap provider cannot accept, so I kept the current model.";
      default:
        return `Rule ${rule} applied.`;
    }
  }

  pi.registerCommand("route", {
    description: "Show routing status in plain language",
    handler: async (_args: string, ctx: any) => {
      const last = state.lastDecision;
      const rules = last?.appliedRules ?? [];
      const lines: string[] = [];
      if (state.disabled) {
        lines.push(
          `Routing is off. Every call uses ${state.pinnedModel ?? policy.models.strong}, because a baseline configuration pins one model.`,
        );
      } else if (!last) {
        lines.push(
          `Routing is on. No call has been routed yet. The first call will start on ${policy.models.strong}.`,
        );
      } else {
        lines.push(
          `Routing is on. The last call used ${last.model} at ${last.effort} effort.`,
        );
        lines.push(
          `The rule engine suggested ${last.proposed ?? last.model} because: ${last.engineReason ?? "no reason recorded"}.`,
        );
        if (rules.length === 0) {
          lines.push("No policy rule changed the suggestion, so it was used as proposed.");
        } else {
          lines.push("Policy then changed the result:");
          for (const rule of rules) lines.push(`- ${ruleSentence(rule)}`);
        }
        lines.push(
          last.changed
            ? "The model changed on that call. The next call keeps it unless a rule says otherwise."
            : "The model did not change on that call.",
        );
      }
      lines.push("What the policy allows:");
      lines.push(`- strong model: ${policy.models.strong}`);
      lines.push(`- cheap model: ${policy.models.cheap}`);
      lines.push(`- cost ceiling: $${policy.ceiling_usd}`);
      lines.push(`- floor paths: ${policy.floors.paths.join(", ") || "none"}`);
      lines.push("- provider changes: to the strong model any time; to the cheap model only at a user turn");
      lines.push(
        `- latency target: p50 ${policy.latency_gate.p50_ms} ms / p95 ${policy.latency_gate.p95_ms} ms (documented, not enforced on routing)`,
      );
      lines.push(`- cost so far: $${state.costSoFar.toFixed(6)}; switches: ${state.switchCount}`);
      say(ctx, lines.join("\n"));
    },
  });

  pi.registerCommand("route-disable", {
    description: "Disable automatic routing and pin current model",
    handler: async (args: string, ctx: any) => {
      state.disabled = true;
      if (args && args.trim()) state.pinnedModel = args.trim();
      else if (!state.pinnedModel) state.pinnedModel = (state.currentProvider && state.currentId)
        ? `${state.currentProvider}/${state.currentId}` : policy.models.strong;
      say(ctx, `routing disabled; pinned=${state.pinnedModel}`);
    },
  });

  pi.registerCommand("route-enable", {
    description: "Re-enable automatic routing",
    handler: async (_args: string, ctx: any) => {
      state.disabled = false;
      state.pinnedModel = null;
      say(ctx, "routing enabled");
    },
  });

  pi.registerCommand("route-receipt", {
    description: "Show end-of-task routing receipt",
    handler: async (_args: string, ctx: any) => {
      const cacheHitRate = state.totalInput + state.totalCacheRead > 0
        ? state.totalCacheRead / (state.totalInput + state.totalCacheRead + state.totalCacheWrite)
        : 0;
      const pinnedCost = costAtPrices(policy, policy.models.strong, {
        input: state.totalInput,
        cacheRead: state.totalCacheRead,
        cacheWrite: state.totalCacheWrite,
        output: state.totalOutput,
      });
      const text = [
        `model mix: ${JSON.stringify(state.modelMix)}`,
        `switches: ${state.switchCount}`,
        `total cost (actual): $${state.costSoFar.toFixed(6)}`,
        `input (uncached): ${state.totalInput}`,
        `cache read: ${state.totalCacheRead}`,
        `cache write: ${state.totalCacheWrite}`,
        `output: ${state.totalOutput}`,
        `cache hit rate: ${(cacheHitRate * 100).toFixed(1)}%`,
        `pinned-A cost (estimate): ${pinnedCost === null ? "n/a" : `$${pinnedCost.toFixed(6)}`}`,
        `pinned-A model: ${policy.models.strong}`,
      ].join("\n");
      say(ctx, text);
    },
  });

  pi.on("session_shutdown", async () => {
    console.error("[router] receipt: " + JSON.stringify({
      modelMix: state.modelMix,
      switches: state.switchCount,
      cost: state.costSoFar,
      input: state.totalInput,
      cacheRead: state.totalCacheRead,
      cacheWrite: state.totalCacheWrite,
      output: state.totalOutput,
    }));
  });
}
