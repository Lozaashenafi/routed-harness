# KNOWN_GAPS

- Gemini cache hit unobserved (prefixes under 4,096-token minimum).
- `reason=retry` and `reason=direct` (compaction summaries) not exercised
  against real providers.
- Harbor plugin injection is verified end to end on one non-held-out task
  (2026-12-12): plugin load, `route()`, real model call, provider response,
  usage, cost, trace and receipt. Evidence:
  `harness/harbor-injection/OBSERVED-2026-12-12-smoke.txt`.
- Every routing decision in that run stayed on the strong model
  (`step_down_not_earned`), so a real *switch* and a real Gemini call inside
  Harbor are still unobserved. The cost saving of the plugin is therefore not
  yet measured in Harbor.
- Harbor installs Pi on every trial; setup is slow and can fail before the agent
  starts. The install now retries 3 times on network errors, and smoke runs use
  a setup timeout multiplier of 4. This is still an infrastructure risk for the
  15 benchmark runs.
- The benchmark is not started: no held-out run exists yet, and `RESULTS.md`,
  `FAILURES.md`, `CLAIMS.md` and `MEMO.md` have no Stage 7 data.
- Latency thresholds are placeholders with no arithmetic behind them.
- Cost ceiling ($2.00) is loose vs. the measured tuning task (~38x).
- Policy thresholds are PROPOSED, not agreed.
- Plugin source implemented in `plugin/router.ts` (Stages 1–6).
- No dotenv loader in the Pi bundle; `.env` must be exported manually.
