# MEMO

Recommendation to VP. Based on partial benchmark evidence (10 of 15 runs).

## What the evidence shows
- Per-request routing across providers works in real runs. Pinned mode
  writes a trace entry for every request. The plugin loads secrets from a
  0600 file and never exposes them in process arguments.
- Token-aware throttling works: 40 of 67 Gemini requests waited in the
  task 1 B rerun, with no HTTP 429. The sliding window and shared state file
  are verified end to end.
- 2 of 10 completed runs passed verification (copier A, fusesoc A), both
  with Claude Sonnet 5.5 at ~$0.04 and ~$0.03. All other runs scored 0.0.
- In Best (routed) mode, the run stayed on Claude (`step_down_not_earned`),
  so no Gemini savings were observed. A longer or harder task set may be needed
  to trigger step-down.
- Setup is now the main blocker: 7 of the last 8 attempted runs failed
  during environment setup with no API calls. The benchmark cannot be completed
  until setup is stabilized.

## Recommendation
1. Stabilize setup first. Build a prebuilt Docker image with Node 22 and
   Pi 1.8.0 pinned (base `node:22-slim` is already local). This removes the
   network dependency that causes the npm install failures.
2. Do not claim a routing benefit yet. The data shows routing stays on
   Claude in Best mode, so no Gemini savings were observed.
3. Keep policy thresholds PROPOSED. The benchmark did not change them.
4. Treat cost figures as estimates. They come from Pi session logs and
   local price tables, not provider invoices.
5. Complete the remaining 5 configurations after the prebuilt image is ready.