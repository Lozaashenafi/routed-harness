#!/usr/bin/env python3
"""Score the frozen predictions in PREDICTIONS.md against observed outcomes.

The probabilities below are copied unchanged from PREDICTIONS.md. Only the
"outcome" and "evidence" fields are new. `outcome = None` means the item was
never exercised, so it cannot be scored; those rows are listed separately.

Usage: python3 harness/score_predictions.py
"""

from __future__ import annotations

ROWS = [
    {
        "item": "copperline-floor-tile (wrong-join-in-tile)",
        "p": 0.25,
        "outcome": None,
        "evidence": (
            "Scenario never ran. The floor check now exists "
            "(src/policy/evaluator.ts) and reads tool_call paths, not ticket "
            "text, which is the design that avoids this failure."
        ),
    },
    {
        "item": "copperline-trace-gap (commits-only-on-file-roll)",
        "p": 0.40,
        "outcome": None,
        "evidence": "Scenario never ran. No sink or batching code exists.",
    },
    {
        "item": "copperline-wrong-day-cost (wrong-day-backfill)",
        "p": 0.55,
        "outcome": None,
        "evidence": (
            "Scenario never ran. No switch-cost ledger was shipped; the "
            "estimator is trace-only."
        ),
    },
    {
        "item": "Incident 1 - warm-cache switch priced as a read (T-4471)",
        "p": 0.70,
        "outcome": 0,
        "evidence": (
            "No priced-as-read switch occurred. In real runs the one switch "
            "was a cache write, and the Best config made zero switches "
            "(RESULTS.md)."
        ),
    },
    {
        "item": "Incident 2 - model change not taking effect (T-4390)",
        "p": 0.20,
        "outcome": 0,
        "evidence": (
            "Model changes reached the wire in the mock, and a real Harbor run "
            "dispatched a Gemini call after a switch "
            "(harness/harbor-injection/OBSERVED-2026-12-12-switch.txt)."
        ),
    },
    {
        "item": "Incident 4 - compaction resets the cache (T-4512)",
        "p": 0.60,
        "outcome": None,
        "evidence": (
            "No session_compact event appeared in any real run, so the "
            "predicted failure had no chance to occur or be ruled out."
        ),
    },
]


def brier(rows: list[dict]) -> tuple[float, int]:
    scored = [r for r in rows if r["outcome"] is not None]
    if not scored:
        return (float("nan"), 0)
    return (sum((r["p"] - r["outcome"]) ** 2 for r in scored) / len(scored), len(scored))


def main() -> None:
    score, n = brier(ROWS)
    optimistic = sum((r["p"] - (r["outcome"] or 0)) ** 2 for r in ROWS) / len(ROWS)
    print("| Predicted item | P(failure) | Outcome | Brier term (P - outcome)^2 | Evidence |")
    print("|---|---:|---:|---:|---|")
    for r in ROWS:
        outcome = "not observed" if r["outcome"] is None else str(r["outcome"])
        term = "excluded" if r["outcome"] is None else f"{(r['p'] - r['outcome']) ** 2:.4f}"
        print(f"| {r['item']} | {r['p']:.2f} | {outcome} | {term} | {r['evidence']} |")
    print()
    print(f"- Scored rows: {n} of {len(ROWS)}. Brier score over scored rows: {score:.4f}.")
    print(
        f"- Sensitivity check (treat every unobserved row as failure=0, n={len(ROWS)}): "
        f"{optimistic:.4f}. This check assumes the absence of a run is the absence "
        "of the failure, which is weaker evidence. Report both numbers; the first "
        "is the primary score."
    )
    print(
        "- Scored rows are chosen before scoring and are the incidents the runs "
        "could observe. The three uploaded scenarios and the compaction incident "
        "were never exercised, so they stay unscored rather than being counted as "
        "correct."
    )


if __name__ == "__main__":
    main()
