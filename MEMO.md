# MEMO

Recommendation to VP. Based on partial benchmark evidence (4 of 15 runs).

## What the evidence shows
- Per-request routing across providers works in real runs. Pinned mode
  writes a trace entry for every request. The plugin loads secrets from a
  0600 file and never exposes them in process arguments.
- Token-aware throttling works: 40 of 67 Gemini requests waited in the
  task 1 B rerun, with no HTTP 429. The sliding window and shared state file
  are verified end to end.
- No task passed verification (all rewards 0.0). The agent did not solve the
  onboarding tests in task 1 under any configuration. One test failed in
  task 2 A.
- Setup is the main blocker: 4 of 13 attempted runs failed during npm
  install before any agent ran. No API calls were made in those runs.

## Recommendation
1. Stabilize setup first. Pre-build a Docker image with Node 22 and
   Pi 1.8.0, or cache the npm package. Do not run the remaining 11 trials
   until setup is reliable.
2. Do not claim a routing benefit yet. The data shows routing stays on
   Claude in Best mode (`step_down_not_earned`), so no Gemini savings
   were observed. A longer or harder task set may be needed to trigger
   step-down.
3. Keep policy thresholds PROPOSED. The benchmark did not change them.
4. Treat cost figures as estimates. They come from Pi session logs and
   local price tables, not provider invoices.