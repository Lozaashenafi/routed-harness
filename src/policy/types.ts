// Types for the routed-harness policy engine.
// Policy evaluation is deliberately independent of any model-selection engine.

export type Reason = "user" | "continuation" | "retry" | "direct";

export interface PriceRow {
  input: number;
  cache_write_5m?: number;
  cache_write_1h?: number;
  cache_write?: number;
  cache_read: number;
  output: number;
}

export interface PolicyConfig {
  engine?: "rule" | "scorer";
  models: { strong: string; cheap: string };
  floors: { paths: string[] };
  ceiling_usd: number;
  step_down_clean_turns: number;
  step_up_same_region_edits: number;
  latency_gate: { p50_ms: number; p95_ms: number };
  prices: Record<string, PriceRow>;
  transitions: Record<string, Record<string, string[]>>;
}

export interface PolicyInput {
  policy: PolicyConfig;
  currentModel: string;
  proposedModel: string;
  reason?: Reason;
  taskCostSoFar: number;
  touchedPaths?: string[];
  cleanTurns?: number;
  sameRegionEdits?: number;
}

export interface PolicyResult {
  finalModel: string;
  changed: boolean; // finalModel !== currentModel
  allowed: boolean; // proposed accepted unchanged
  appliedRules: string[];
  reason: string;
}

export class PolicyConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PolicyConfigError";
  }
}
