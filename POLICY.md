# POLICY

Routing rules for the plugin. Every rule here has code behind it in `plugin/`
and a test. Thresholds marked **PROPOSED** are not agreed; they are defaults
pending user confirmation (see `DESIGN.md` §2).

## Floors (applied in code AFTER the engine, never from ticket text)

- **Sonnet 5.5 floor (PROPOSED)** on paths under `payments/` and `auth/`,
  decided from the files the agent actually touches via Pi's `tool_call`
  event — never from the task text. Task text can never push a call below a
  floor.

## Ceiling

- **$2.00 per task (PROPOSED).** Breach pins config B for the remainder of the
  task; it does not abort. ~38x the measured tuning task cost ($0.0529612).

## Step down

- **After 2 consecutive clean turns** (no failing tool result), step to the
  cheap tier. PROPOSED.

## Step up

- **3rd edit of the same file region** without success forces a step up to the
  strong tier. PROPOSED.

## Latency gate

- **p50 > 12s or p95 > 35s (PROPOSED, placeholder).** NOT ENFORCED. The value
  is loaded and validated and `/route` prints it, but no code reads it to pick
  a model. `route()` runs before the call and gets no duration, and
  `after_provider_response` carries status + headers only. The measured call
  p50/p95 per run is in `RESULTS.md`; it is reported, not acted on.

## Provider rate limit (protective control, not a routing threshold)

- **Google Gemini: 12 requests per 60 s, sliding window.** The free-tier limit
  is 15/min per model, and a real run hit HTTP 429 after 15 calls. The limiter
  waits for a free slot; it never drops or reroutes a request. The wait is
  recorded as `rateLimitWaitMs`. State is a file that `routed_pi.py` copies
  into the container before a run and back to the host after it, so consecutive
  runs share the window. Runs must be sequential.
- This value is a safety margin chosen for the free tier, not a tuning
  threshold. A paid key can raise it with `ROUTE_RATE_LIMIT_RPM`.

## Provider transition table (asymmetric, from real-provider evidence)

- `Gemini → Claude`: legal on any reason.
- `Claude → Gemini`: legal only on `reason: "user"`.
- A history guard also runs after the policy: if the latest assistant turn has
  tool calls without a `thoughtSignature`, a switch to Gemini is blocked and
  the current model stays. Empty history and older foreign tool turns are
  allowed. Measured in `harness/real-provider/OBSERVED-2026-12-11.md`.
- Mid-turn cross-provider step-down cannot reach the provider: the policy
  transition table and the history guard both stop it.
- The rate limiter delays every Gemini call before dispatch. It is an extra
  safety net, not a routing decision.

## Cache pricing

- A model/effort switch is a **cache write** on the new provider, never a read.
- Per-provider, per-operation price rows (see `policy/route-policy.yaml` and
  `docs/PI_API_1.8.0.md` §9). No single global multiplier.
- Compaction marks the cache cold.
