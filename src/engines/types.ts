// Decision engine interface. Engines only recommend; policy approves/rejects.

export type Effort = "low" | "medium" | "high";
export type EngineName = "rule" | "scorer";

export interface Signals {
  currentModel: string;
  failedCommands: number;
  failedTests: number;
  repeatedEdits: number;
  lackOfProgress: boolean;
  complexity: number; // 0..1 task-complexity indicator
  costSoFar: number;
  cleanTurns: number;
  sensitivePathsTouched: boolean;
  turnsElapsed: number;
}

export interface Recommendation {
  model: string;
  effort: Effort;
  reason: string;
  signals: Signals;
  confidence?: number;
  engine: EngineName;
}

export interface DecisionEngine {
  name: EngineName;
  recommend(signals: Signals, policy: { strong: string; cheap: string }): Recommendation;
}
