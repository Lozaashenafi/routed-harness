import type { DecisionEngine, Recommendation, Signals } from "./types.ts";

export interface FeatureWeights {
  failedCommand: number;
  failedTest: number;
  repeatedEdit: number;
  lackOfProgress: number;
  complexity: number;
  sensitive: number;
  bias: number;
}

const DEFAULT_WEIGHTS: FeatureWeights = {
  failedCommand: 0.35,
  failedTest: 0.3,
  repeatedEdit: 0.1,
  lackOfProgress: 0.2,
  complexity: 0.25,
  sensitive: 0.4,
  bias: -0.2,
};

export class FeatureScorerEngine implements DecisionEngine {
  name = "scorer" as const;
  private readonly weights: FeatureWeights;
  private readonly threshold: number;

  constructor(opts: { weights?: Partial<FeatureWeights>; threshold?: number } = {}) {
    this.weights = { ...DEFAULT_WEIGHTS, ...(opts.weights ?? {}) };
    this.threshold = opts.threshold ?? 0.5;
  }

  recommend(signals: Signals, policy: { strong: string; cheap: string }): Recommendation {
    const w = this.weights;
    const score =
      w.failedCommand * Math.min(signals.failedCommands, 3) +
      w.failedTest * Math.min(signals.failedTests, 3) +
      w.repeatedEdit * Math.min(signals.repeatedEdits, 5) +
      w.lackOfProgress * (signals.lackOfProgress ? 1 : 0) +
      w.complexity * signals.complexity +
      w.sensitive * (signals.sensitivePathsTouched ? 1 : 0) +
      w.bias;

    const wantStrong = score >= this.threshold;
    const model = wantStrong ? policy.strong : policy.cheap;
    const effort: "low" | "medium" | "high" =
      score >= 0.8 ? "high" : score >= 0.5 ? "medium" : "low";

    const top = [
      signals.failedCommands > 0 ? "failed_commands" : null,
      signals.failedTests > 0 ? "failed_tests" : null,
      signals.repeatedEdits >= 3 ? "repeated_edits" : null,
      signals.lackOfProgress ? "lack_of_progress" : null,
      signals.complexity >= 0.7 ? "high_complexity" : null,
      signals.sensitivePathsTouched ? "sensitive_paths" : null,
    ].filter(Boolean) as string[];
    const reason = top.length ? top.join(",") : "routine";

    return {
      model,
      effort,
      reason,
      signals,
      confidence: Math.max(0, Math.min(1, score)),
      engine: "scorer",
    };
  }
}
