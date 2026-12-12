# RESULTS

Official held-out benchmark (5 tasks x 3 configs = 15 planned). Runs are
sequential. Costs are local price-table estimates from Pi session logs, not
provider invoices. Full artifacts under `jobs/official/`.

## Completed runs

| Task | Config | Model | Requests | Reward | Est. cost (USD) | Trace |
|---|---|---|---|---|---|---|
| nesquena__hermes-webui-330_interface | A (Claude) | anthropic/claude-sonnet-5-5 | 6 | 0.0 | 0.0658534 | jobs/official/.../A/.../agent/decisions.jsonl |
| nesquena__hermes-webui-330_interface | B (Gemini) rerun | google/gemini-3.1-flash-lite | 67 | 0.0 | 0.1211204 | jobs/official/.../B2/.../agent/decisions.jsonl |
| nesquena__hermes-webui-330_interface | Best (routed) | anthropic/claude-sonnet-5-5 | 7 | 0.0 | 0.0692961 | jobs/official/.../Best/.../agent/decisions.jsonl |
| pyinfra-dev__pyinfra-1679_interface | A (Claude) | anthropic/claude-sonnet-5-5 | 3 | 0.0 | 0.0353662 | jobs/official/.../A/.../agent/decisions.jsonl |

## Failed or invalid runs

| Task | Config | Reason | API calls? |
|---|---|---|---|
| nesquena__hermes-webui-330_interface | B (attempt 1) | npm install failed in setup | no |
| nesquena__hermes-webui-330_interface | B (attempt 2) | Gemini free-tier TPM quota (HTTP 429) after 11 requests | yes (invalid) |
| pyinfra-dev__pyinfra-1679_interface | B (x3) | npm install failed in setup | no |
| pyinfra-dev__pyinfra-1679_interface | Best (x1) | npm install failed in setup | no |
| copier-org__copier-2646 | A | setup failed before install (empty trial log) | no |
| olofk__fusesoc-776_interface | A | setup failed before install (empty trial log) | no |
| sigma67__ytmusicapi-909_interface | A | setup failed before install (empty trial log) | no |

## Not yet run

Tasks 3, 4 and 5 (B and Best for task 2) are not yet run because of the
environment setup failures above.

## Totals (completed agent runs only)

- Completed runs: 4 (A x2, B rerun x1, Best x1).
- Total estimated cost: ~0.29164 USD (sum of the four rows above).
- All rewards: 0.0. No task passed verification.