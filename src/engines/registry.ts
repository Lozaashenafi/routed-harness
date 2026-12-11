import type { DecisionEngine, EngineName } from "./types.ts";
import { RuleBasedEngine } from "./rule-based.ts";
import { FeatureScorerEngine } from "./feature-scorer.ts";

export function createEngine(name: EngineName): DecisionEngine {
  switch (name) {
    case "rule":
      return new RuleBasedEngine();
    case "scorer":
      return new FeatureScorerEngine();
    default:
      throw new Error(`unknown engine: ${name}`);
  }
}

export const ENGINE_NAMES: EngineName[] = ["rule", "scorer"];

export function isEngineName(v: unknown): v is EngineName {
  return v === "rule" || v === "scorer";
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateRecommendation(
  rec: unknown,
  allowedModels: string[],
): ValidationResult {
  const errors: string[] = [];
  if (!rec || typeof rec !== "object") {
    return { valid: false, errors: ["recommendation must be an object"] };
  }
  const r = rec as Record<string, unknown>;
  if (typeof r.model !== "string" || !allowedModels.includes(r.model)) {
    errors.push("model must be an allowed model id");
  }
  if (r.effort !== "low" && r.effort !== "medium" && r.effort !== "high") {
    errors.push("effort must be low|medium|high");
  }
  if (typeof r.reason !== "string" || r.reason.trim() === "") {
    errors.push("reason must be a non-empty string");
  }
  if (!r.signals || typeof r.signals !== "object") {
    errors.push("signals must be an object");
  }
  if (r.confidence !== undefined) {
    if (typeof r.confidence !== "number" || r.confidence < 0 || r.confidence > 1) {
      errors.push("confidence must be in [0,1]");
    }
  }
  return { valid: errors.length === 0, errors };
}
