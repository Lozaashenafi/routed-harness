# CLAIMS

Evidence-backed claims. Each cites file + line or URL + date read, and a
confidence level.

Confidence meaning:

- **High**: direct artifact from a real run, or an official price page, and the
  artifact reproduces the number.
- **Medium**: artifact exists but covers one run, one provider, or one path, so
  it may not generalize.
- **Low**: code-level or mock-level evidence only. Not observed against a real
  provider.

## Routing and provider behavior (earlier)

| Claim | Evidence | Confidence |
|---|---|---|
| Per-request routing is real, including across providers. | `harness/mock/OBSERVED-2026-12-11.txt` | Medium (mock provider, not a real one) |
| Cross-provider mid-turn Claude -> Gemini fails with HTTP 400 `INVALID_ARGUMENT` "Function call is missing a thought_signature". | `harness/real-provider/OBSERVED-2026-12-11.md` | High (reproduced twice, real provider) |
| Gemini -> Claude mid-turn works; Claude -> Gemini at a turn boundary (`reason=user`) works. | Same file. | High (real provider) |
| A switch is a cache write, not a read: T3 first Claude call reported `cacheRead=1310, cacheWrite=1132`; the read came from a previous Claude prefix, never Gemini. | Same file. | High (real usage fields) |
| Provider price ratio (Sonnet 5.5 vs Gemini 3.1 Flash-Lite): input 8.0x, output 6.67x, cached read 3.33x. | `docs/PI_API_1.8.0.md` §9 | High (price table, computed ratio) |
| Tuning-run cost recomputed from price rows matches Pi's `cost.total` exactly ($0.0529612). | `harness/tuning/OBSERVED-2026-12-11.md` | High (arithmetic reproduces the number) |
| Anthropic prices: $2 / $2.50 / $0.10 / $10 per 1M for Sonnet 5.5 (input / 5m write / read / output). | `https://platform.claude.com/docs/en/about-claude/pricing`, read 2026-12-11 | High (official page) |
| Gemini implicit caching has no write premium; a miss bills at full input. | `https://ai.google.dev/gemini-api/docs/caching`, read 2026-12-11 | High (official page) |
| Pi clamps thinking levels to the physical model (asked `off`, recorded `minimal`). | `harness/real-provider/OBSERVED-2026-12-11.md` | High (observed in a real session) |
| No Anthropic subscription row in Pi 1.8.0: Claude in Pi = API key. | `docs/providers.md` (no subscription entry) | Medium (absence of a row, not a statement of intent) |

## Official benchmark (Stage 7)

Each claim below is true of the artifacts in `jobs/official/` as of
2026-12-13. `RESULTS.md` is generated from those artifacts by
`harness/benchmark/summarize.py`.

| Claim | Evidence | Confidence |
|---|---|---|
| Secret handoff works without command-line exposure: plugin logs `[router] loaded secrets: ANTHROPIC_API_KEY,GEMINI_API_KEY` from a 0600 file. | `jobs/official/nesquena__hermes-webui-330_interface/B2/.../agent/pi.txt` | High (real run, one trial) |
| Token-aware throttling works in a real run: 40 of 67 Gemini requests waited, shared state file v2 persisted, no HTTP 429. | `.../B2/.../agent/decisions.jsonl` | High (real run; one trial only) |
| Pinned mode writes a trace entry with `engine: "pinned"` in all runs. | All `decisions.jsonl` files under `jobs/official/` | High (checked across all 18 attempts) |
| Completed runs stayed on the pinned model for every request. | `RESULTS.md` (model mix per run) | High (trace-level) |
| No pass-to-pass failure in any valid run except the task 1 B rerun. | `RESULTS.md`, "Failed tests" | High (verifier reports) |
| Setup is no longer the main blocker: the prebuilt image `copperline-pi:1.8.0` builds and carries Node v22.24.0, npm 10.9.9, Pi 1.8.0. | `harness/docker/Dockerfile.pi`; image build log in this session | Medium (image verified; the two remaining trials have not been rerun) |
| Two tasks passed verification (copier A and Best, fusesoc A, B, B twice, Best). | `RESULTS.md` | High (verifier rewards) |
| The routed configuration made zero model switches in every Best run. | `RESULTS.md` (`Switch` column) | High (trace `changed` field) |
| The benchmark is incomplete: 17 valid trials, 13 of 15 configurations. | `RESULTS.md`, generated totals | High (derived from artifacts) |
