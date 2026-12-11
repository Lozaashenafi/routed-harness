# routed-harness

Pi 1.8.0 routing plugin that picks model + reasoning effort per LLM call, prices
model/effort switches against the prompt cache, and proves savings on held-out
SWE-rebench tasks. Three configurations are compared on the same task set:

- **Config A** — pinned strong: Claude Sonnet 5.5 (`anthropic/claude-sonnet-5-5`).
- **Config B** — pinned cheap: Gemini 3.1 Flash-Lite (`google/gemini-3.1-flash-lite`).
- **Best** — the routing plugin (A/B plus the policy in `policy/`).

Final deliverable due Saturday 20:00 UTC.

## Repository layout

```
README.md          install and run
POLICY.md          routing rules
DESIGN.md          architecture and verified findings
HELDOUT.md         the five held-out task IDs
RESULTS.md         A vs B vs Best
PREDICTIONS.md     predicted failures (FROZEN)
FAILURES.md        observed failures
CLAIMS.md          evidence-backed claims
KNOWN_GAPS.md      known limitations
MEMO.md            recommendation to VP
plugin/            Pi routing plugin source
policy/            policy configuration
runs/              Harbor results for A, B, Best
traces/            routing decision JSONL
docs/              verified Pi 1.8.0 API and price citations
harness/           platform tests (mock + real-provider + tuning)
```

## Install and run

Pi 1.8.0 runs inside the `pi-dev` container (node:22-slim) with the repo mounted
at `/work`. Credentials are plain env vars with no dotenv loader in the bundle:

```
ANTHROPIC_API_KEY=...
GEMINI_API_KEY=...
```

Export them before running Pi, or pass `--env-file .env` to Harbor.

Harbor benchmark runs must pin the version:

```
harbor run -p <taskdir> --agent pi --model anthropic/claude-sonnet-5-5 \
  --ak version=1.8.0 --env-file .env -n 1 -k 1 -o /tmp/harbor-jobs -y
```

(Harbor's default install is `@latest`, which was 1.9.1 on 2026-12-11.)

See `docs/PI_API_1.8.0.md` for the full API and price citation table.
