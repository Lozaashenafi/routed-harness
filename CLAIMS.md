# CLAIMS

Evidence-backed claims. Each cites file + line or URL + date read.

## Routing and provider behavior (earlier)
- Per-request routing is real, including across providers:
  `harness/mock/OBSERVED-2026-12-11.txt`.
- Cross-provider mid-turn Claude -> Gemini fails with HTTP 400
  `INVALID_ARGUMENT` "Function call is missing a thought_signature":
  `harness/real-provider/OBSERVED-2026-12-11.md`.
- Gemini -> Claude mid-turn works; Claude -> Gemini at turn boundary
  (`reason=user`) works: same file.
- A switch is a cache write, not a read: T3 first Claude call reported
  `cacheRead=1310, cacheWrite=1132` (real split), read came from a previous
  Claude prefix, never Gemini.
- Provider price ratio (Sonnet 5.5 vs Gemini 3.1 Flash-Lite): input 8.0x,
  output 6.67x, cached read 3.33x. `docs/PI_API_1.8.0.md` §9.
- Tuning-run cost recomputed from price rows matches Pi's `cost.total`
  exactly ($0.0529612): `harness/tuning/OBSERVED-2026-12-11.md`.
- Anthropic prices: $2 / $2.50 / $0.10 / $10 per 1M for Sonnet 5.5
  (input / 5m write / read / output). `https://platform.claude.com/docs/en/about-claude/pricing`, read 2026-12-11.
- Gemini implicit caching has no write premium; a miss bills at full input.
  `https://ai.google.dev/gemini-api/docs/caching`, read 2026-12-11.
- Pi clamps thinking levels to the physical model (asked `off`, recorded
  `minimal`): `harness/real-provider/OBSERVED-2026-12-11.md`.
- No Anthropic subscription row in Pi 1.8.0: `docs/providers.md` (no
  subscription entry). Claude in Pi = API key.

## Official benchmark (Stage 7)
- Secret handoff works without command-line exposure: plugin logs
  `[router] loaded secrets: ANTHROPIC_API_KEY,GEMINI_API_KEY` from a 0600
  file. Evidence: `jobs/official/nesquena__hermes-webui-330_interface/B2/.../agent/pi.txt`.
- Token-aware throttling works in a real run: 40 of 67 Gemini requests waited
  (`rateLimitWaitMs > 0`), shared state file v2 persisted with token entries,
  no HTTP 429. Evidence: `.../B2/.../agent/decisions.jsonl`.
- Pinned mode writes a trace entry with `engine: "pinned"` in all runs.
- All completed runs stayed on the pinned model for every request (67 Gemini in
  B rerun; 6/7 Claude in task 1 A/Best; 3 Claude in task 2 A).
- No pass-to-pass failures in any completed run. Every failure is a task
  test that the agent did not solve.
- The task agent (Gemini Flash-Lite) did not solve the onboarding tests in
  task 1, in either the quota run or the clean rerun.
- Setup is an infrastructure risk: npm install of Pi failed in 4 of the 13
  attempted runs. No API calls were made in those runs.