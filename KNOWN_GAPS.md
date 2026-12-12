# KNOWN_GAPS

- Held-out task ID list not yet supplied by the program team.
- Gemini cache hit unobserved (prefixes under 4,096-token minimum).
- `reason=retry` and `reason=direct` (compaction summaries) not exercised
  against real providers.
- Harbor plugin injection via a custom agent subclass is verified for load and
  routing (`routed_pi.py`); a full routed model call inside Harbor is not yet
  confirmed because two setup runs failed on network/timeout.
- Harbor installs Pi on every trial; setup is slow and can fail before the agent
  starts. This is an infrastructure risk for the 15 benchmark runs.
- Latency thresholds are placeholders with no arithmetic behind them.
- Cost ceiling ($2.00) is loose vs. the measured tuning task (~38x).
- Policy thresholds are PROPOSED, not agreed.
- Plugin source implemented in `plugin/router.ts` (Stages 1–6).
- No dotenv loader in the Pi bundle; `.env` must be exported manually.
