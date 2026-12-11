# FAILURES

Observed failures.

- Tuning run `swe-rebench/a2aproject__a2a-python-472` (Sonnet 5.5, 1.8.0):
  reward 0.0 (3 failed, 78 passed). Task not solved. Outcome, not a quality
  claim. See `harness/tuning/OBSERVED-2026-12-11.md`.
- Mid-turn Claude → Gemini switch: HTTP 400 `INVALID_ARGUMENT`
  (thought_signature). Reproduced twice. See `harness/real-provider/OBSERVED-2026-12-11.md`.
- Gemini cache hit: unobserved (prefixes under 4,096-token minimum).

No plugin-runtime failures yet (Stage 1 not started).
