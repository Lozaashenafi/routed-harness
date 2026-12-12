# RESULTS

Official held-out benchmark (5 tasks x 3 configs = 15 planned). Runs are
sequential. Costs are local price-table estimates from Pi session logs, not
provider invoices. Full artifacts under `jobs/official/`.

Trial-level `result.json` (under each trial directory) is the source of truth
for reward, cost, model and exceptions. Job-level `result.json` is not used.

## Valid completed runs (17 of 19 attempted trials)

| Task | Config | Run | Model | Requests | Reward | Est. cost (USD) |
|---|---|---|---|---|---|---|
| nesquena__hermes-webui-330_interface | A | 2026-12-12__17-50-28 | anthropic/claude-sonnet-5-5 | 6 | 0.0 | 0.0658534 |
| nesquena__hermes-webui-330_interface | B | 2026-12-12__18-10-55 | google/gemini-3.1-flash-lite | 11 | 0.0 | 0.023990975 |
| nesquena__hermes-webui-330_interface | B (rerun) | 2026-12-12__19-11-52 | google/gemini-3.1-flash-lite | 67 | 0.0 | 0.121120375 |
| nesquena__hermes-webui-330_interface | Best | 2026-12-12__18-17-49 | anthropic/claude-sonnet-5-5 | 7 | 0.0 | 0.0692961 |
| pyinfra-dev__pyinfra-1679_interface | A | 2026-12-12__19-37-04 | anthropic/claude-sonnet-5-5 | 3 | 0.0 | 0.0353662 |
| pyinfra-dev__pyinfra-1679_interface | B (att 1) | 2026-12-12__19-57-56 | google/gemini-3.1-flash-lite | 11 | 0.0 | 0.0381866 |
| pyinfra-dev__pyinfra-1679_interface | B (att 2) | 2026-12-12__20-03-44 | google/gemini-3.1-flash-lite | 21 | 0.0 | 0.025444575 |
| pyinfra-dev__pyinfra-1679_interface | Best | 2026-12-12__20-02-11 | anthropic/claude-sonnet-5-5 | 5 | 0.0 | 0.0299761 |
| copier-org__copier-2646 | A | 2026-12-12__20-07-42 | anthropic/claude-sonnet-5-5 | 6 | 1.0 | 0.0400566 |
| copier-org__copier-2646 | B (att 1) | 2026-12-12__20-28-37 | google/gemini-3.1-flash-lite | 11 | 0.0 | 0.016080775 |
| copier-org__copier-2646 | B (att 2) | 2026-12-12__20-31-02 | google/gemini-3.1-flash-lite | 8 | 0.0 | 0.0053305 |
| copier-org__copier-2646 | Best | 2026-12-12__20-32-38 | anthropic/claude-sonnet-5-5 | 5 | 1.0 | 0.0325416 |
| olofk__fusesoc-776_interface | A | 2026-12-12__20-11-03 | anthropic/claude-sonnet-5-5 | 5 | 1.0 | 0.0315763 |
| olofk__fusesoc-776_interface | B (att 1) | 2026-12-12__20-34-11 | google/gemini-3.1-flash-lite | 6 | 1.0 | 0.007057525 |
| olofk__fusesoc-776_interface | B (att 2) | 2026-12-12__20-35-02 | google/gemini-3.1-flash-lite | 11 | 1.0 | 0.017461625 |
| olofk__fusesoc-776_interface | Best | 2026-12-12__20-36-23 | anthropic/claude-sonnet-5-5 | 5 | 1.0 | 0.0281357 |
| sigma67__ytmusicapi-909_interface | A | 2026-12-12__20-13-31 | anthropic/claude-sonnet-5-5 | 6 | 0.0 | 0.0570531 |

## Failed setup (no valid trial-level result)

| Task | Config | Run | Symptom |
|---|---|---|---|
| nesquena__hermes-webui-330_interface | B | 2026-12-12__18-05-03 | npm install of Pi failed during setup (NonZeroAgentExitCodeError) |

## Not yet run

| Task | Config | Reason |
|---|---|---|
| sigma67__ytmusicapi-909_interface | B | Environment degraded; not started |
| sigma67__ytmusicapi-909_interface | Best | Environment degraded; not started |

## Totals

- Valid completed runs: 17 (trial-level).
- Configurations with at least one valid result: 13 of 15.
- Invalid/failed setup runs: 1.
- Not run: 2.
- Total estimated cost (valid runs): 0.644528 USD.
- Passes: 6 valid runs with reward 1.0 (copier A, copier Best, olofk A, olofk B x2, olofk Best). All other valid runs: reward 0.0.
- No pass-to-pass failures in any valid run.
- The benchmark is NOT complete: 2 of 15 configurations lack valid trial-level results.
