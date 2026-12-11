import { test } from "node:test";
import assert from "node:assert/strict";
import { loadPolicy } from "./loader.ts";
import {
  evaluatePolicy,
  isModelAllowed,
  isSensitivePath,
  hasSensitiveTouch,
  ceilingBreached,
  transitionAllowed,
} from "./evaluator.ts";

const policy = loadPolicy("policy/route-policy.yaml");
const STRONG = policy.models.strong;
const CHEAP = policy.models.cheap;

test("isModelAllowed: strong and cheap allowed", () => {
  assert.equal(isModelAllowed(policy, STRONG), true);
  assert.equal(isModelAllowed(policy, CHEAP), true);
  assert.equal(isModelAllowed(policy, "foo/bar"), false);
});

test("isSensitivePath: payments and auth prefixes", () => {
  assert.equal(isSensitivePath(policy, "payments/x.ts"), true);
  assert.equal(isSensitivePath(policy, "auth/login.ts"), true);
  assert.equal(isSensitivePath(policy, "src/foo.ts"), false);
  assert.equal(hasSensitiveTouch(policy, ["src/a.ts", "payments/b.ts"]), true);
  assert.equal(hasSensitiveTouch(policy, ["src/a.ts"]), false);
});

test("ceilingBreached: boundary", () => {
  assert.equal(ceilingBreached(policy, 1.99), false);
  assert.equal(ceilingBreached(policy, 2.0), true);
  assert.equal(ceilingBreached(policy, 2.01), true);
});

test("transitionAllowed: Claude->Gemini only on user", () => {
  assert.equal(transitionAllowed(policy, STRONG, CHEAP, "user"), true);
  assert.equal(transitionAllowed(policy, STRONG, CHEAP, "continuation"), false);
  assert.equal(transitionAllowed(policy, STRONG, CHEAP, "retry"), false);
  assert.equal(transitionAllowed(policy, STRONG, CHEAP, "direct"), false);
});

test("transitionAllowed: Gemini->Claude any reason", () => {
  for (const r of ["user", "continuation", "retry", "direct"] as const) {
    assert.equal(transitionAllowed(policy, CHEAP, STRONG, r), true);
  }
});

test("transitionAllowed: same model always allowed", () => {
  assert.equal(transitionAllowed(policy, STRONG, STRONG, "continuation"), true);
  assert.equal(transitionAllowed(policy, CHEAP, CHEAP, "continuation"), true);
});

test("evaluate: allowed model accepted with no rules", () => {
  const r = evaluatePolicy({
    policy,
    currentModel: STRONG,
    proposedModel: STRONG,
    reason: "continuation",
    taskCostSoFar: 0,
  });
  assert.equal(r.finalModel, STRONG);
  assert.equal(r.allowed, true);
  assert.deepEqual(r.appliedRules, []);
});

test("evaluate: disallowed model rejected, keeps current", () => {
  const r = evaluatePolicy({
    policy,
    currentModel: STRONG,
    proposedModel: "foo/bar",
    reason: "user",
    taskCostSoFar: 0,
  });
  assert.equal(r.finalModel, STRONG);
  assert.equal(r.allowed, false);
  assert.ok(r.appliedRules.includes("model_not_allowed"));
});

test("evaluate: sensitive path forces strong (floor)", () => {
  const r = evaluatePolicy({
    policy,
    currentModel: CHEAP,
    proposedModel: CHEAP,
    reason: "user",
    taskCostSoFar: 0,
    touchedPaths: ["payments/billing.ts"],
  });
  assert.equal(r.finalModel, STRONG);
  assert.ok(r.appliedRules.includes("sensitive_path_floor"));
});

test("evaluate: floor holds for any engine output", () => {
  for (const proposed of [STRONG, CHEAP]) {
    for (const current of [STRONG, CHEAP]) {
      const r = evaluatePolicy({
        policy,
        currentModel: current,
        proposedModel: proposed,
        reason: "user",
        taskCostSoFar: 0,
        touchedPaths: ["auth/login.ts"],
      });
      assert.equal(r.finalModel, STRONG, `proposed=${proposed} current=${current}`);
    }
  }
});

test("evaluate: sensitive floor overrides ceiling", () => {
  const r = evaluatePolicy({
    policy,
    currentModel: STRONG,
    proposedModel: CHEAP,
    reason: "user",
    taskCostSoFar: 10,
    touchedPaths: ["auth/login.ts"],
  });
  assert.equal(r.finalModel, STRONG);
  assert.ok(r.appliedRules.includes("sensitive_path_floor"));
  assert.ok(r.appliedRules.includes("cost_ceiling"));
});

test("evaluate: ceiling pins cheap when no floor", () => {
  const r = evaluatePolicy({
    policy,
    currentModel: STRONG,
    proposedModel: STRONG,
    reason: "user",
    taskCostSoFar: 2.0,
  });
  assert.equal(r.finalModel, CHEAP);
  assert.ok(r.appliedRules.includes("cost_ceiling"));
});

test("evaluate: ceiling boundary (just under does not breach)", () => {
  const r = evaluatePolicy({
    policy,
    currentModel: STRONG,
    proposedModel: STRONG,
    reason: "user",
    taskCostSoFar: 1.999,
  });
  assert.equal(r.finalModel, STRONG);
  assert.ok(!r.appliedRules.includes("cost_ceiling"));
});

test("evaluate: step up on 3rd same-region edit", () => {
  const r2 = evaluatePolicy({
    policy,
    currentModel: CHEAP,
    proposedModel: CHEAP,
    reason: "user",
    taskCostSoFar: 0,
    sameRegionEdits: 2,
  });
  assert.equal(r2.finalModel, CHEAP); // below threshold
  const r3 = evaluatePolicy({
    policy,
    currentModel: CHEAP,
    proposedModel: CHEAP,
    reason: "user",
    taskCostSoFar: 0,
    sameRegionEdits: 3,
  });
  assert.equal(r3.finalModel, STRONG);
  assert.ok(r3.appliedRules.includes("step_up"));
});

test("evaluate: step down requires clean turns", () => {
  // 1 clean turn: not enough -> stays strong
  const r1 = evaluatePolicy({
    policy,
    currentModel: STRONG,
    proposedModel: CHEAP,
    reason: "user",
    taskCostSoFar: 0,
    cleanTurns: 1,
  });
  assert.equal(r1.finalModel, STRONG);
  assert.ok(r1.appliedRules.includes("step_down_not_earned"));
  // 2 clean turns: earned -> cheap (transition legal on user)
  const r2 = evaluatePolicy({
    policy,
    currentModel: STRONG,
    proposedModel: CHEAP,
    reason: "user",
    taskCostSoFar: 0,
    cleanTurns: 2,
  });
  assert.equal(r2.finalModel, CHEAP);
});

test("evaluate: step down boundary (1 vs 2)", () => {
  const r = evaluatePolicy({
    policy,
    currentModel: STRONG,
    proposedModel: CHEAP,
    reason: "user",
    taskCostSoFar: 0,
    cleanTurns: 2,
  });
  assert.equal(r.finalModel, CHEAP);
});

test("evaluate: mid-turn Claude->Gemini blocked (no-switch)", () => {
  const r = evaluatePolicy({
    policy,
    currentModel: STRONG,
    proposedModel: CHEAP,
    reason: "continuation",
    taskCostSoFar: 0,
    cleanTurns: 5,
  });
  assert.equal(r.finalModel, STRONG);
  assert.ok(r.appliedRules.includes("transition_not_allowed"));
});

test("evaluate: Gemini->Claude mid-turn allowed", () => {
  const r = evaluatePolicy({
    policy,
    currentModel: CHEAP,
    proposedModel: STRONG,
    reason: "continuation",
    taskCostSoFar: 0,
  });
  assert.equal(r.finalModel, STRONG);
  assert.equal(r.changed, true);
});

test("evaluate: no-switch keeps current", () => {
  const r = evaluatePolicy({
    policy,
    currentModel: STRONG,
    proposedModel: CHEAP,
    reason: "continuation",
    taskCostSoFar: 0,
  });
  assert.equal(r.finalModel, STRONG);
  assert.equal(r.changed, false);
});

test("evaluate: ceiling breach mid-turn cannot switch to cheap cross-provider", () => {
  // strong->cheap on continuation is illegal; ceiling wants cheap but transition blocks
  const r = evaluatePolicy({
    policy,
    currentModel: STRONG,
    proposedModel: STRONG,
    reason: "continuation",
    taskCostSoFar: 5,
  });
  assert.equal(r.finalModel, STRONG);
  assert.ok(r.appliedRules.includes("cost_ceiling"));
  assert.ok(r.appliedRules.includes("transition_not_allowed"));
});
