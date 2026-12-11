# KNOWN_GAPS

- Held-out task ID list not yet supplied by the program team.
- Gemini cache hit unobserved (prefixes under 4,096-token minimum).
- `reason=retry` and `reason=direct` (compaction summaries) not exercised
  against real providers.
- Harbor plugin injection via a custom agent subclass unverified.
- Whether a Harbor-run Pi picks up a plugin from `plugin/` unverified.
- Latency thresholds are placeholders with no arithmetic behind them.
- Cost ceiling ($2.00) is loose vs. the measured tuning task (~38x).
- Policy thresholds are PROPOSED, not agreed.
- Plugin source is still a placeholder (`plugin/hello.ts`); Stage 1 not started.
- No dotenv loader in the Pi bundle; `.env` must be exported manually.
