# CLAIMS

Evidence-backed claims. Each cites file + line or URL + date read.

- Per-request routing is real, including across providers:
  `harness/mock/OBSERVED-2026-12-11.txt`.
- Cross-provider mid-turn Claude → Gemini fails with HTTP 400
  `INVALID_ARGUMENT` "Function call is missing a thought_signature":
  `harness/real-provider/OBSERVED-2026-12-11.md`.
- Gemini → Claude mid-turn works; Claude → Gemini at turn boundary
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
