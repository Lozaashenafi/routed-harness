import type {
  PolicyConfig,
  PolicyInput,
  PolicyResult,
  Reason,
} from "./types.ts";


export function isModelAllowed(policy: PolicyConfig, model: string): boolean {
  return model === policy.models.strong || model === policy.models.cheap;
}

export function isSensitivePath(policy: PolicyConfig, p: string): boolean {
  return policy.floors.paths.some((prefix) => p.startsWith(prefix));
}

export function hasSensitiveTouch(policy: PolicyConfig, paths: string[]): boolean {
  return paths.some((p) => isSensitivePath(policy, p));
}

export function ceilingBreached(policy: PolicyConfig, costSoFar: number): boolean {
  return costSoFar >= policy.ceiling_usd;
}

export function transitionAllowed(
  policy: PolicyConfig,
  from: string,
  to: string,
  reason: Reason | undefined,
): boolean {
  if (from === to) return true;
  const r = reason ?? "continuation";
  const allowed = policy.transitions[from]?.[to];
  if (!Array.isArray(allowed)) return false;
  return allowed.includes(r);
}

export function evaluatePolicy(input: PolicyInput): PolicyResult {
  const {
    policy,
    currentModel,
    proposedModel,
    reason,
    taskCostSoFar,
    touchedPaths = [],
    cleanTurns = 0,
    sameRegionEdits = 0,
  } = input;

  const appliedRules: string[] = [];
  let desired = proposedModel;

  // 1. Model allowlist.
  if (!isModelAllowed(policy, proposedModel)) {
    appliedRules.push("model_not_allowed");
    desired = currentModel;
  }

  // 2. Cost ceiling pins cheap for the remainder of the task.
  if (ceilingBreached(policy, taskCostSoFar)) {
    appliedRules.push("cost_ceiling");
    const sensitive = hasSensitiveTouch(policy, touchedPaths);
    const stepUpEarned = sameRegionEdits >= policy.step_up_same_region_edits;
    if (!sensitive && !stepUpEarned) {
      desired = policy.models.cheap;
    }
  }

  // 3. Sensitive-path floor: strong minimum on touched files (overrides ceiling).
  if (hasSensitiveTouch(policy, touchedPaths)) {
    appliedRules.push("sensitive_path_floor");
    desired = policy.models.strong;
  }

  // 4. Step up on repeated same-region edits.
  if (sameRegionEdits >= policy.step_up_same_region_edits) {
    appliedRules.push("step_up");
    desired = policy.models.strong;
  }

  // 5. Step-down gating: cheap requires earned clean turns.
  //    (Ceiling-driven pins bypass this; they are a hard cost control.)
  const ceilingApplied = appliedRules.includes("cost_ceiling");
  if (
    desired === policy.models.cheap &&
    currentModel === policy.models.strong &&
    cleanTurns < policy.step_down_clean_turns &&
    !ceilingApplied
  ) {
    appliedRules.push("step_down_not_earned");
    desired = currentModel;
  }

  // 6. Transition legality (provider constraint): illegal => no-switch.
  if (desired !== currentModel) {
    const legal = transitionAllowed(policy, currentModel, desired, reason);
    if (!legal) {
      appliedRules.push("transition_not_allowed");
      desired = currentModel;
    }
  }

  const finalModel = desired;
  const changed = finalModel !== currentModel;
  const allowed = appliedRules.length === 0;

  const reasonText =
    appliedRules.length === 0
      ? "no rules applied; proposed model accepted"
      : `applied: ${appliedRules.join(", ")}`;

  return { finalModel, changed, allowed, appliedRules, reason: reasonText };
}

