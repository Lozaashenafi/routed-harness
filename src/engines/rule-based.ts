import type { DecisionEngine, Recommendation, Signals } from "./types.ts";

export class RuleBasedEngine implements DecisionEngine {
  name = "rule" as const;
  private readonly stepUpThreshold: number;

  constructor(opts: { stepUpThreshold?: number } = {}) {
    this.stepUpThreshold = opts.stepUpThreshold ?? 3;
  }

  recommend(signals: Signals, policy: { strong: string; cheap: string }): Recommendation {
    const reasons: string[] = [];
    let wantStrong = false;

    if (signals.failedCommands > 0) {
      wantStrong = true;
      reasons.push("failed_commands");
    }
    if (signals.failedTests > 0) {
      wantStrong = true;
      reasons.push("failed_tests");
    }
    if (signals.repeatedEdits >= this.stepUpThreshold) {
      wantStrong = true;
      reasons.push("repeated_edits");
    }
    if (signals.lackOfProgress) {
      wantStrong = true;
      reasons.push("lack_of_progress");
    }
    if (signals.complexity >= 0.7) {
      wantStrong = true;
      reasons.push("high_complexity");
    }
    if (signals.sensitivePathsTouched) {
      wantStrong = true;
      reasons.push("sensitive_paths");
    }

    const model = wantStrong ? policy.strong : policy.cheap;
    const effort: "low" | "medium" | "high" = wantStrong
      ? (signals.failedTests > 0 || signals.failedCommands > 0 ? "high" : "medium")
      : "low";

    if (reasons.length === 0) reasons.push("routine");

    return {
      model,
      effort,
      reason: reasons.join(","),
      signals,
      confidence: wantStrong ? 0.8 : 0.6,
      engine: "rule",
    };
  }
}
