# POLICY

Routing rules for the plugin. Every rule here has code behind it in `plugin/`
and a test. Thresholds marked **PROPOSED** are not agreed; they are defaults
pending user confirmation (see `DESIGN.md` §2).

## Floors (applied in code AFTER the engine, never from ticket text)

- **Sonnet 5.5 floor** on paths under `payments/` and `auth/`, decided from the
  files the agent actually touches via Pi's `tool_call` event — never from the
  task text. Task text can never push a call below a floor.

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

- **p50 > 12s or p95 > 35s (PROPOSED, placeholder).** Decides the *next* call
  only, since `route()` receives no duration and `after_provider_response`
  carries status + headers only.

## Provider transition table (asymmetric, from real-provider evidence)

- `Gemini → Claude`: legal on any reason.
- `Claude → Gemini`: legal only on `reason: "user"`.
- Mid-turn cross-provider step-down is impossible by construction (provider
  error, not a caught exception).

## Cache pricing

- A model/effort switch is a **cache write** on the new provider, never a read.
- Per-provider, per-operation price rows (see `policy/route-policy.yaml` and
  `docs/PI_API_1.8.0.md` §9). No single global multiplier.
- Compaction marks the cache cold.
