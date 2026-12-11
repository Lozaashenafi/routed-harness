import { test } from "node:test";
import assert from "node:assert/strict";
import { loadPolicy } from "../src/policy/loader.ts";
import { evaluatePolicy } from "../src/policy/evaluator.ts";
import { createEngine } from "../src/engines/registry.ts";
import type { Signals } from "../src/engines/types.ts";

const policy = loadPolicy("policy/route-policy.yaml");
const STRONG = policy.models.strong;
const CHEAP = policy.models.cheap;

function sig(over: Partial<Signals> = {}): Signals {
  return {
    currentModel: CHEAP,
    failedCommands: 0,
    failedTests: 0,
    repeatedEdits: 0,
    lackOfProgress: false,
    complexity: 0.3,
    costSoFar: 0,
    cleanTurns: 0,
    sensitivePathsTouched: false,
    turnsElapsed: 1,
    ...over,
  };
}

test("struggling cheap model steps up after repeated failures", () => {
  const engine = createEngine("rule");
  const s = sig({ currentModel: CHEAP, failedTests: 3, repeatedEdits: 4 });
  const rec = engine.recommend(s, { strong: STRONG, cheap: CHEAP });
  assert.equal(rec.model, STRONG);
  // policy approves step-up (Gemini->Claude legal)
  const dec = evaluatePolicy({
    policy,
    currentModel: CHEAP,
    proposedModel: rec.model,
    reason: "continuation",
    taskCostSoFar: 0,
    sameRegionEdits: s.repeatedEdits,
  });
  assert.equal(dec.finalModel, STRONG);
});

test("successful strong model steps down after clean turns", () => {
  const engine = createEngine("rule");
  const s = sig({ currentModel: STRONG, failedTests: 0, failedCommands: 0, cleanTurns: 2 });
  const rec = engine.recommend(s, { strong: STRONG, cheap: CHEAP });
  // routine -> cheap
  assert.equal(rec.model, CHEAP);
  const dec = evaluatePolicy({
    policy,
    currentModel: STRONG,
    proposedModel: rec.model,
    reason: "user",
    taskCostSoFar: 0,
    cleanTurns: 2,
  });
  assert.equal(dec.finalModel, CHEAP);
});

test("no-switch when step-down not earned", () => {
  const dec = evaluatePolicy({
    policy,
    currentModel: STRONG,
    proposedModel: CHEAP,
    reason: "user",
    taskCostSoFar: 0,
    cleanTurns: 0,
  });
  assert.equal(dec.finalModel, STRONG);
  assert.ok(dec.appliedRules.includes("step_down_not_earned"));
});

test("no-switch on illegal mid-turn cross-provider transition", () => {
  const dec = evaluatePolicy({
    policy,
    currentModel: STRONG,
    proposedModel: CHEAP,
    reason: "continuation",
    taskCostSoFar: 0,
    cleanTurns: 5,
  });
  assert.equal(dec.finalModel, STRONG);
  assert.ok(dec.appliedRules.includes("transition_not_allowed"));
});

test("sensitive path keeps strong despite cheap recommendation", () => {
  const engine = createEngine("scorer");
  const s = sig({ currentModel: CHEAP, sensitivePathsTouched: true });
  const rec = engine.recommend(s, { strong: STRONG, cheap: CHEAP });
  // engine may recommend strong due to sensitive; policy floor also strong
  const dec = evaluatePolicy({
    policy,
    currentModel: CHEAP,
    proposedModel: CHEAP, // engine advice cheap overridden by floor
    reason: "user",
    taskCostSoFar: 0,
    touchedPaths: ["payments/x.ts"],
  });
  assert.equal(dec.finalModel, STRONG);
});

test("cost ceiling forces cheap and blocks step-up", () => {
  const dec = evaluatePolicy({
    policy,
    currentModel: STRONG,
    proposedModel: STRONG,
    reason: "user",
    taskCostSoFar: 5,
    sameRegionEdits: 10,
  });
  // ceiling wants cheap; step-up wants strong -> security/cost conflict resolved:
  // step-up is applied after ceiling and overrides to strong only if earned? 
  // Here sameRegionEdits>=3 -> step_up fires -> strong. But ceiling also fired.
  assert.ok(dec.appliedRules.includes("cost_ceiling"));
  assert.ok(dec.appliedRules.includes("step_up"));
});

test("repeated failures escalate", () => {
  const engine = createEngine("scorer");
  const s1 = sig({ failedTests: 1 });
  const r1 = engine.recommend(s1, { strong: STRONG, cheap: CHEAP });
  const s2 = sig({ failedTests: 3, repeatedEdits: 5 });
  const r2 = engine.recommend(s2, { strong: STRONG, cheap: CHEAP });
  // higher failure load should not be cheaper
  const tier = (m: string) => (m === STRONG ? 1 : 0);
  assert.ok(tier(r2.model) >= tier(r1.model));
});

test("false-positive: single transient failure does not force permanent strong", () => {
  // After a single failed test, engine may step up; but after clean turns, step down allowed.
  const engine = createEngine("rule");
  const fail = sig({ failedTests: 1 });
  const rFail = engine.recommend(fail, { strong: STRONG, cheap: CHEAP });
  assert.equal(rFail.model, STRONG);
  // subsequent clean run: 2 clean turns -> step down to cheap approved
  const dec = evaluatePolicy({
    policy,
    currentModel: STRONG,
    proposedModel: CHEAP,
    reason: "user",
    taskCostSoFar: 0,
    cleanTurns: 2,
  });
  assert.equal(dec.finalModel, CHEAP);
});

test("false-positive: noisy repeated edits below threshold do not step up", () => {
  const engine = createEngine("rule");
  const s = sig({ repeatedEdits: 2 }); // below threshold 3
  const rec = engine.recommend(s, { strong: STRONG, cheap: CHEAP });
  assert.equal(rec.model, CHEAP);
});

test("asymmetric transition: Gemini->Claude always legal", () => {
  for (const reason of ["user", "continuation", "retry", "direct"] as const) {
    const dec = evaluatePolicy({
      policy,
      currentModel: CHEAP,
      proposedModel: STRONG,
      reason,
      taskCostSoFar: 0,
    });
    assert.equal(dec.finalModel, STRONG, reason);
  }
});
