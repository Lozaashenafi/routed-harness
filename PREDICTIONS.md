# PREDICTIONS

Scored on Saturday with a Brier score against FAILURES.md. Frozen after Wednesday 20:00 UTC.

Probabilities are my honest estimate that **my plugin** causes the named failure in this week's tuning or held-out runs, as of 2026-12-09. The plugin as it exists today is one file, `plugin/hello.ts`, which only logs that the extension loaded; there is no floor check, no switch-cost ledger, no receipt rendering, no Pi lifecycle subscription, and no provider has been exercised. Where a failure is driven by Pi or a provider, I count it as "caused by my plugin" only if my design triggers it.

| Item | Kind | P(plugin causes it) | Reason (feature/gap as of today) |
|---|---|---:|---|
| `copperline-floor-tile` (wrong-join-in-tile on `finance-dashboard`) | uploaded scenario | 0.25 | Floor check is not written yet (`plugin/hello.ts` only); the only way this fires is if I later implement a path check that trusts ticket-reported paths. Evidence that would move this: a written floor check plus a test that compares reported vs edited paths. |
| `copperline-trace-gap` (commits-only-on-file-roll on `trace-sink`) | uploaded scenario | 0.40 | No trace-sink commit/flush logic exists today; the risk appears only if I add batching and flush on file roll without an explicit commit mode. Evidence that would move this: implementing `sink_commit_mode` and observing `sink_lag_within`. |
| `copperline-wrong-day-cost` (wrong-day-backfill on `cost-rollup`) | uploaded scenario | 0.55 | Switch-cost ledger is not written yet, so the mispricing cannot occur today; if I ship it keyed on prefix hash alone (the current design intent), the backfill-shaped mispricing follows. Evidence that would move this: ledger unit test `test_ledger_prices_rewrite_on_model_or_effort_change`. |
| Incident 1 — warm-cache switch priced as a read (T-4471) | design incident | 0.70 | Ledger is unwritten and its intended key is prefix-hash-only, ignoring model and effort; rules table also has no dwell time, so oscillation is built into the intended design. Highest confidence of the set. Evidence that would move this: passing the ledger rewrite test. |
| Incident 2 — model change not taking effect (T-4390) | design incident | 0.20 | `pi-model-staging` is UNVERIFIED; no provider has been tested and no mid-run `setModel` has been observed. My plugin only causes this if Pi actually binds model/effort once per run AND my design issues a mid-run change. Evidence that would move this: the mock-provider probe in the incident's observation plan. |
| Incident 4 — compaction resets the cache (T-4512) | design incident | 0.60 | Plugin subscribes to no Pi lifecycle events today (hello-world only), so compaction rewrites would be unattributed; long SWE tasks make compaction plausible, but whether 1.8.0 exposes `session_compact` is UNVERIFIED. Evidence that would move this: checking the installed 1.8.0 event types. |

## Post-freeze scoring (added 2026-12-13)

The probabilities above are unchanged. This section adds each item's observed
outcome and the Brier score. Regenerate with `python3 harness/score_predictions.py`.

Each row maps a prediction to a concrete outcome artifact, so a reader can check
the score instead of trusting the summary.

| Predicted item | P(failure) | Outcome | Brier term (P - outcome)^2 | Evidence |
|---|---:|---:|---:|---|
| copperline-floor-tile (wrong-join-in-tile) | 0.25 | not observed | excluded | Scenario never ran. The floor check now exists (`src/policy/evaluator.ts`) and reads tool_call paths, not ticket text, which is the design that avoids this failure. |
| copperline-trace-gap (commits-only-on-file-roll) | 0.40 | not observed | excluded | Scenario never ran. No sink or batching code exists. |
| copperline-wrong-day-cost (wrong-day-backfill) | 0.55 | not observed | excluded | Scenario never ran. No switch-cost ledger was shipped; the estimator is trace-only. |
| Incident 1 - warm-cache switch priced as a read (T-4471) | 0.70 | 0 | 0.4900 | No priced-as-read switch occurred. In real runs the one switch was a cache write, and the Best config made zero switches (`RESULTS.md`). |
| Incident 2 - model change not taking effect (T-4390) | 0.20 | 0 | 0.0400 | Model changes reached the wire in the mock, and a real Harbor run dispatched a Gemini call after a switch (`harness/harbor-injection/OBSERVED-2026-12-12-switch.txt`). |
| Incident 4 - compaction resets the cache (T-4512) | 0.60 | not observed | excluded | No `session_compact` event appeared in any real run, so the predicted failure had no chance to occur or be ruled out. |

- Scored rows: 2 of 6. **Brier score over scored rows: 0.2650.**
- Sensitivity check (treat every unobserved row as failure=0, n=6): 0.2358.
  That check assumes no run means no failure, which is weaker evidence. The
  0.2650 figure is the primary score.
- The three uploaded scenarios and the compaction incident were never
  exercised. They stay unscored instead of being counted as correct.
- Two of the three scored rows were confident wrong, which is the useful
  result: the incident that I rated most likely (0.70) did not happen, and the
  one I rated least likely (0.20) is the only one the runs could have exposed
  and did not.

Notes:
- Incident 3 (floor check on reported paths) is folded into the floor-check row above; the floor check itself is NOT implemented, so that row's probability is driven by implementation choices I have not made yet.
- No row is 0.5. Rows I am least sure about (Incident 2, Incident 4) name the specific evidence that would move them rather than defaulting to 0.5.