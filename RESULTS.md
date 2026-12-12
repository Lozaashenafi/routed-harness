# RESULTS

Official held-out benchmark (5 tasks x 3 configs = 15 planned). Runs are
sequential. Costs are local price-table estimates from Pi session logs, not
provider invoices. Full artifacts under `jobs/official/`.

## Valid completed runs (10 of 15)

| Task | Config | Model | Requests | Reward | Est. cost (USD) |
|---|---|---|---|---|---|
| nesquena__hermes-webui-330_interface | A (Claude) | anthropic/claude-sonnet-5-5 | 6 | 0.0 | 0.0658534 |
| nesquena__hermes-webui-330_interface | B (Gemini) rerun | google/gemini-3.1-flash-lite | 67 | 0.0 | 0.1211204 |
| nesquena__hermes-webui-330_interface | Best (routed) | anthropic/claude-sonnet-5-5 | 7 | 0.0 | 0.0692961 |
| pyinfra-dev__pyinfra-1679_interface | A (Claude) | anthropic/claude-sonnet-5-5 | 3 | 0.0 | 0.0353662 |
| pyinfra-dev__pyinfra-1679_interface | B (Gemini) att 1 | google/gemini-3.1-flash-lite | 11 | 0.0 | 0.0381866 |
| pyinfra-dev__pyinfra-1679_interface | B (Gemini) att 2 | google/gemini-3.1-flash-lite | 21 | 0.0 | 0.0254446 |
| pyinfra-dev__pyinfra-1679_interface | Best (routed) | anthropic/claude-sonnet-5-5 | 5 | 0.0 | 0.0299761 |
| copier-org__copier-2646 | A (Claude) | anthropic/claude-sonnet-5-5 | 6 | 1.0 | 0.0400566 |
| olofk__fusesoc-776_interface | A (Claude) | anthropic/claude-sonnet-5-5 | 5 | 1.0 | 0.0315763 |
| sigma67__ytmusicapi-909_interface | A (Claude) | anthropic/claude-sonnet-5-5 | 6 | 0.0 | 0.0570531 |

## Invalid runs (completed but not usable)

| Task | Config | Reason | API calls? |
|---|---|---|---|
| nesquena__hermes-webui-330_interface | B (second attempt) | Gemini free-tier TPM quota (HTTP 429) after 11 requests | yes (invalid) |

## Failed setup (no trial-level result, no agent, no API calls)

| Task | Config | Attempt | Symptom |
|---|---|---|---|
| nesquena__hermes-webui-330_interface | B | 1 | npm install of Pi failed |
| copier-org__copier-2646 | B | 1 | npm install / early failure (520-byte trial.log) |
| copier-org__copier-2646 | B | 2 | npm install / early failure (520-byte trial.log) |
| copier-org__copier-2646 | Best | 1 | early failure (empty trial.log) |
| olofk__fusesoc-776_interface | B | 1 | early failure (0-byte trial.log) |
| olofk__fusesoc-776_interface | B | 2 | early failure (520-byte trial.log) |
| olofk__fusesoc-776_interface | Best | 1 | early failure (empty output dir) |

## Not yet run

| Task | Config | Reason |
|---|---|---|
| sigma67__ytmusicapi-909_interface | B | Environment degraded; not started |
| sigma67__ytmusicapi-909_interface | Best | Environment degraded; not started |

## Totals

- Valid completed runs: 10 of 15 planned.
- Invalid runs: 1.
- Failed setup: 7.
- Not run: 2.
- Total estimated cost (valid runs): ~0.51393 USD.
- Passes: 2 (copier A, fusesoc A). All other valid runs: reward 0.0.
- No pass-to-pass failures in any valid run.
- The benchmark is NOT complete: 5 of 15 configurations lack valid trial-level results.