# KNOWN_GAPS

- Gemini cache hit is now OBSERVED (2026-12-12 initial-Gemini run):
  196,948 cache-read tokens over 15 calls, cacheWrite 0. Real Gemini responses
  are also observed (15 calls). Evidence:
  `harness/harbor-injection/OBSERVED-2026-12-12-initial-gemini.txt`.
- The Gemini key is on the FREE TIER: 15 requests per minute. Call 16 of that
  run failed with HTTP 429. The error is preserved in
  `harness/harbor-injection/OBSERVED-2026-12-12-429.txt`. A sliding-window
  limiter now targets 12/min (`src/rate/limiter.ts`), delays instead of
  dropping, and shares state across runs through `routed_pi.py`. It is covered
  by unit and mock tests and **VERIFIED in a real Harbor run** (task 1 B rerun:
  40 of 67 requests waited, no 429).
- Concurrent Harbor runs are not safe with the shared rate-limit state file.
  Run the 15 trials one at a time.
- The limiter only sees requests that go through the plugin. All official
  configurations use `RoutedPi`, so this covers the benchmark. A standard
  `pi` agent would bypass it.
- A real mid-turn Claude -> Gemini switch is still not run against a provider;
  the history guard that blocks it has unit and mock tests only. The real run
  covered the initial-selection path, not a switch.
- `reason=retry` and `reason=direct` (compaction summaries) not exercised
  against real providers.
- Harbor plugin injection is verified end to end on one non-held-out task
  (2026-12-12): plugin load, `route()`, real model call, provider response,
  usage, cost, trace and receipt. Evidence:
  `harness/harbor-injection/OBSERVED-2026-12-12-smoke.txt`.
- A real *switch decision* inside Harbor is now observed (2026-12-12): the
  cost-ceiling rule moved the run from Sonnet 5.5 to Gemini 3.1 Flash Lite on
  real recorded cost, and Pi dispatched the Gemini call. Evidence:
  `harness/harbor-injection/OBSERVED-2026-12-12-switch.txt`.
- Cross-provider tool history is now guarded in code
  (`src/policy/history.ts`, wired in `plugin/router.ts`). A latest assistant
  turn with unsigned tool calls blocks a switch to Gemini; empty history and
  older foreign tool turns are allowed. Unit and mock tests cover it. A real
  Gemini response is now observed, but a real mid-turn switch is not; the saved
  amount is still unmeasured.
- The stale trace lines came from the uploaded `traces/decisions.jsonl`.
  `routed_pi.py` now excludes `traces` from the upload and deletes the trace
  file in the container before the agent starts.
- Harbor installs Pi on every trial; setup is slow and can fail before the agent
  starts. The install now retries 3 times on any error, and smoke runs use a
  setup timeout multiplier of 4. This is now the main blocker: 7 of the last 8
  attempted runs failed during environment setup (0-byte to 520-byte trial.log).
  The npm debug log could not be captured because the container was destroyed.
- The benchmark is incomplete: 10 of 15 planned runs have valid trial-level
  results. 5 configurations lack valid results (3 failed setup, 2 not started).
- Latency thresholds are placeholders with no arithmetic behind them.
- Cost ceiling ($2.00) is loose vs. the measured tuning task (~38x).
- Policy thresholds are PROPOSED, not agreed: ceiling $2.00, step-down after
  2 clean turns, step-up on the 3rd same-region edit, latency p50 12 s / p95
  35 s, and the `payments/` + `auth/` Sonnet floor. They were not changed for
  the benchmark.
- Plugin source implemented in `plugin/router.ts` (Stages 1-6).
- No dotenv loader in the Pi bundle; `.env` must be exported manually.
- Secret handoff verified: keys travel in a 0600 file, never in argv or
  `docker exec -e`. Evidence: `jobs/official/nesquena__hermes-webui-330_interface/B2/.../agent/pi.txt`.
- Harbor job-level `result.json` is stale (written before finalization). Use the
  trial-level `result.json` for rewards, cost and model. The trial-level
  `agent/decisions.jsonl` is the source of truth for request-level routing.