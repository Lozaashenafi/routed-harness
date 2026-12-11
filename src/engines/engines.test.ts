import { test } from "node:test";
import assert from "node:assert/strict";
import { loadPolicy } from "../policy/loader.ts";
import { createEngine, validateRecommendation, ENGINE_NAMES } from "./registry.ts";
import { RuleBasedEngine } from "./rule-based.ts";
import { FeatureScorerEngine } from "./feature-scorer.ts";
import { evaluatePolicy } from "../policy/evaluator.ts";

const policy = loadPolicy("policy/route-policy.yaml");
const STRONG = policy.models.strong;
const CHEAP = policy.models.cheap;

function baseSignals(overrides: Partial<import("./types.ts").Signals> = {}): import("./types.ts").Signals {
  return {
    currentModel: CHEAP,
    failedCommands: 0,
    failedTests: 0,
    repeatedEdits: 0,
    lackOfProgress: false,
    complexity: 0.2,
    costSoFar: 0,
    cleanTurns: 0,
    sensitivePathsTouched: false,
    turnsElapsed: 1,
    ...overrides,
  };
}

test("ENGINE_NAMES has both engines", () => {
  assert.deepEqual(ENGINE_NAMES.sort(), ["rule", "scorer"]);
});

test("createEngine returns correct name", () => {
  assert.equal(createEngine("rule").name, "rule");
  assert.equal(createEngine("scorer").name, "scorer");
});

test("createEngine throws on unknown", () => {
  assert.throws(() => createEngine("nope" as any));
});

test("rule engine: routine -> cheap", () => {
  const e = new RuleBasedEngine();
  const r = e.recommend(baseSignals(), { strong: STRONG, cheap: CHEAP });
  assert.equal(r.model, CHEAP);
  assert.equal(r.effort, "low");
  assert.equal(r.engine, "rule");
  assert.ok(r.reason.includes("routine"));
});

test("rule engine: failed tests -> strong/high", () => {
  const e = new RuleBasedEngine();
  const r = e.recommend(baseSignals({ failedTests: 2 }), { strong: STRONG, cheap: CHEAP });
  assert.equal(r.model, STRONG);
  assert.equal(r.effort, "high");
  assert.ok(r.reason.includes("failed_tests"));
});

test("rule engine: repeated edits -> strong", () => {
  const e = new RuleBasedEngine({ stepUpThreshold: 3 });
  const r = e.recommend(baseSignals({ repeatedEdits: 3 }), { strong: STRONG, cheap: CHEAP });
  assert.equal(r.model, STRONG);
  assert.ok(r.reason.includes("repeated_edits"));
});

test("rule engine: high complexity -> strong", () => {
  const e = new RuleBasedEngine();
  const r = e.recommend(baseSignals({ complexity: 0.9 }), { strong: STRONG, cheap: CHEAP });
  assert.equal(r.model, STRONG);
});

test("rule engine: sensitive paths -> strong", () => {
  const e = new RuleBasedEngine();
  const r = e.recommend(baseSignals({ sensitivePathsTouched: true }), { strong: STRONG, cheap: CHEAP });
  assert.equal(r.model, STRONG);
});

test("scorer engine: routine -> cheap", () => {
  const e = new FeatureScorerEngine();
  const r = e.recommend(baseSignals(), { strong: STRONG, cheap: CHEAP });
  assert.equal(r.model, CHEAP);
  assert.equal(r.engine, "scorer");
});

test("scorer engine: failures push strong", () => {
  const e = new FeatureScorerEngine();
  const r = e.recommend(baseSignals({ failedCommands: 2, failedTests: 1 }), { strong: STRONG, cheap: CHEAP });
  assert.equal(r.model, STRONG);
  assert.ok(typeof r.confidence === "number");
});

test("scorer engine: confidence in [0,1]", () => {
  const e = new FeatureScorerEngine();
  const r = e.recommend(baseSignals({ complexity: 1 }), { strong: STRONG, cheap: CHEAP });
  assert.ok(r.confidence! >= 0 && r.confidence! <= 1);
});

test("engine swapping via config value", () => {
  const name = policy.engine ?? "rule";
  const e = createEngine(name as any);
  const r = e.recommend(baseSignals(), { strong: STRONG, cheap: CHEAP });
  assert.ok(r.model === STRONG || r.model === CHEAP);
  // swap manually
  const other: "rule" | "scorer" = name === "rule" ? "scorer" : "rule";
  const e2 = createEngine(other);
  const r2 = e2.recommend(baseSignals(), { strong: STRONG, cheap: CHEAP });
  assert.equal(r2.engine, other);
});

test("consistent output format across engines", () => {
  for (const n of ENGINE_NAMES) {
    const e = createEngine(n);
    const r = e.recommend(baseSignals(), { strong: STRONG, cheap: CHEAP });
    assert.equal(typeof r.model, "string");
    assert.ok(["low", "medium", "high"].includes(r.effort));
    assert.equal(typeof r.reason, "string");
    assert.equal(typeof r.signals, "object");
    assert.equal(r.engine, n);
  }
});

test("validateRecommendation: valid passes", () => {
  const e = createEngine("rule");
  const r = e.recommend(baseSignals(), { strong: STRONG, cheap: CHEAP });
  const v = validateRecommendation(r, [STRONG, CHEAP]);
  assert.equal(v.valid, true);
  assert.deepEqual(v.errors, []);
});

test("validateRecommendation: invalid model rejected", () => {
  const bad = { model: "x/y", effort: "low", reason: "r", signals: {}, engine: "rule" };
  const v = validateRecommendation(bad, [STRONG, CHEAP]);
  assert.equal(v.valid, false);
  assert.ok(v.errors.some((e) => e.includes("model")));
});

test("validateRecommendation: invalid effort rejected", () => {
  const bad = { model: STRONG, effort: "extreme", reason: "r", signals: {} };
  const v = validateRecommendation(bad, [STRONG, CHEAP]);
  assert.equal(v.valid, false);
  assert.ok(v.errors.some((e) => e.includes("effort")));
});

test("validateRecommendation: missing reason rejected", () => {
  const bad = { model: STRONG, effort: "low", reason: "", signals: {} };
  const v = validateRecommendation(bad, [STRONG, CHEAP]);
  assert.equal(v.valid, false);
});

test("validateRecommendation: non-object rejected", () => {
  const v = validateRecommendation(null, [STRONG, CHEAP]);
  assert.equal(v.valid, false);
});

test("policy rejects otherwise valid engine recommendation on sensitive path", () => {
  const e = createEngine("rule");
  // engine recommends cheap (routine), but touched payments/ -> policy forces strong
  // force proposed cheap scenario (engine would recommend cheap on routine input)
  const r2 = evaluatePolicy({
    policy,
    currentModel: CHEAP,
    proposedModel: CHEAP,
    reason: "user",
    taskCostSoFar: 0,
    touchedPaths: ["payments/billing.ts"],
  });
  assert.equal(r2.finalModel, STRONG);
  assert.ok(r2.appliedRules.includes("sensitive_path_floor"));
});

test("policy rejects disallowed model recommendation", () => {
  // engine somehow proposes unknown model; policy keeps current
  const r = evaluatePolicy({
    policy,
    currentModel: STRONG,
    proposedModel: "unknown/model",
    reason: "user",
    taskCostSoFar: 0,
  });
  assert.equal(r.finalModel, STRONG);
  assert.ok(r.appliedRules.includes("model_not_allowed"));
});
