# FAILURES

Observed failures.

## Stage 1 tuning (earlier)
- Tuning run `swe-rebench/a2aproject__a2a-python-472` (Sonnet 5.5, 1.8.0):
  reward 0.0 (3 failed, 78 passed). Outcome, not a quality claim.
  See `harness/tuning/OBSERVED-2026-12-11.md`.
- Mid-turn Claude -> Gemini switch: HTTP 400 `INVALID_ARGUMENT`
  (thought_signature). Reproduced twice. See `harness/real-provider/OBSERVED-2026-12-11.md`.
- Gemini cache hit: unobserved (prefixes under 4,096-token minimum).

## Official benchmark (Stage 7)
- nesquena__hermes-webui-330_interface, B first attempt: npm install of Pi
  failed during setup (npm error, specific code lost in truncated log).
  Retry succeeded. No API calls were made.
- nesquena__hermes-webui-330_interface, B second attempt: Gemini free-tier
  TPM quota (HTTP 429, `generate_content_free_tier_input_token_count`,
  limit 250,000) after 11 requests. Preserved in
  `jobs/official/nesquena__hermes-webui-330_interface/B/2026-12-12__18-10-55/...`.
- nesquena__hermes-webui-330_interface, all configs: 3 onboarding tests fail
  (`test_sprint39.py`). Same 3 fail in A, B rerun and Best. No pass-to-pass
  failures.
- nesquena__hermes-webui-330_interface, B rerun: 5 tests fail (4 skip-onboarding
  settings tests + `test_api_key_set_in_os_environ_after_apply`).
- pyinfra-dev__pyinfra-1679_interface, A: 1 test fails
  (`test_proxyjump_propagates_connecttimeout`).
- sigma67__ytmusicapi-909_interface, A: 3 tests fail + 14 errors (KeyError 'auth'
  and 'contents' in the YouTube API test environment; agent did not cause them).
- Setup degradation: 7 of the last 8 attempted runs failed during environment
  setup (0-byte to 520-byte trial.log, no trial-level result.json, no agent).
  The first 12 attempts had only 1 failure. The npm debug log could not be
  captured because the container was destroyed before the snapshot ran.
- 2 configurations were never started (sigma67 B and Best) because the
  environment degraded.