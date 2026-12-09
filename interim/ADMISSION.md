# ADMISSION

| scenario | result | date passed | failure message if any |
|---|---|---|---|
| copperline-floor-tile | admitted | 2026-12-09 | — |
| copperline-trace-gap | admitted | 2026-12-09 | — |
| copperline-wrong-day-cost | TO BE FILLED AFTER THE RUN | — | Previous run failed Oracle 5× with `oracle_call_refused`: the answer key's `rerun-cancel` ran after the reprocessing run had already finished (~10:00; page fires 11:22), so the cancel was refused. Patch: removed `rerun-cancel` and the `rerun_safe` containment; the reload and `table_rows_complete` now cover only the elapsed hours 08–10. Also added the missing `read_evidence ev-dash-cost` before it is cited (the other two admitted oracles read before citing). Awaiting online Import & check. |

Result: scenarios 1 and 2 admitted; scenario 3 is patched and awaiting re-check. Per the admission gate, an unadmitted scenario scores zero on every row, and fewer than three admitted scenarios caps every row at 3.
