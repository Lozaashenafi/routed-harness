import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { loadPolicy } from "../src/policy/loader.ts";
import { evaluatePolicy } from "../src/policy/evaluator.ts";
import { createEngine } from "../src/engines/registry.ts";
import { estimateSwitchCost } from "../src/cost/estimator.ts";
import type { Signals } from "../src/engines/types.ts";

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
  lastDecision?: { model: string; effort: string; ts: string };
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
  };
}

function splitModel(m: string): [string, string] {
  const i = m.indexOf("/");
  if (i < 0) return ["anthropic", m];
  return [m.slice(0, i), m.slice(i + 1)];
}

export default function (pi: ExtensionAPI) {
  const policyPath = process.env.ROUTE_POLICY_PATH ?? "policy/route-policy.yaml";
  const policy = loadPolicy(policyPath);
  const engineName = (process.env.ROUTE_ENGINE as any) ?? policy.engine ?? "rule";
  const engine = createEngine(engineName);
  const tracePath = process.env.ROUTE_TRACE_PATH ?? join("traces", "decisions.jsonl");

  let state: RouterState = defaultState();

  function trace(obj: unknown) {
    try {
      mkdirSync(join(tracePath, ".."), { recursive: true });
    } catch {}
    appendFileSync(tracePath, JSON.stringify(obj) + "\n");
  }

  pi.on("session_start", async () => {
    console.error(`[router] loaded engine=${engine.name} policy=${policyPath}`);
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
      const cost = msg.usage?.cost?.total;
      if (typeof cost === "number") state.costSoFar += cost;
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
    route(request: any, ctx: any) {
      if (request?.state && typeof request.state === "object") {
        state = { ...defaultState(), ...request.state };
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

      const finalModel = decision.finalModel;
      const [prov, id] = splitModel(finalModel);
      const model = ctx.modelRegistry.find(prov, id);
      if (!model) throw new Error(`router: no model ${finalModel}`);

      const thinkingLevel =
        rec.effort === "high" ? "high" : rec.effort === "medium" ? "medium" : "low";

      const record = {
        ts: new Date().toISOString(),
        reason: request?.reason,
        engine: rec.engine,
        proposed: rec.model,
        final: finalModel,
        effort: thinkingLevel,
        appliedRules: decision.appliedRules,
        changed: decision.changed,
        approved: decision.allowed,
        estimatedStayCost: est.stay.cost,
        estimatedSwitchCost: est.switch.cost,
        estimatedDelta: est.delta,
        cacheAssumption: est.cacheAssumption,
        cacheWarm: est.cacheWarm,
        signals,
      };
      state.lastDecision = { model: finalModel, effort: thinkingLevel, ts: record.ts };
      state.currentProvider = prov;
      state.currentId = id;
      trace(record);

      console.error(
        `[router] reason=${request?.reason} -> ${finalModel} effort=${thinkingLevel} rules=${decision.appliedRules.join(",") || "none"}`,
      );

      return { model, thinkingLevel: thinkingLevel as any, state };
    },
  });
}
