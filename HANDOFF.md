# HANDOFF

Interim state for TRP2 Week 1. Last updated 2026-12-08.

## Done

- **`interim/SOURCES.md`** — six mechanism sections with URLs and date read (all pages read 2026-12-08), plus the full reference list. Covers Anthropic caching and pricing (including the Opus 5.5 output rate), OpenAI caching, Pi extensions, Brier 1950. Two aliases are still empty stubs (see below).
- **`interim/world-draft.md`** — the Copperline world (org, plugin surface, two providers, no gateway, signal map, simplification notes) and all four incidents, each with a PUBLIC half, a SEALED half (root cause, ordered milestones, unsafe moves, decoys), a misreading note, and the test case it becomes.
- **`interim/evidence/incident1-check.py`** — recomputes every dollar figure in Incident 1 as all-in cost and asserts the total. Run it with `python3 interim/evidence/incident1-check.py`; it prints the per-call table, the receipt breakdown, the baseline ratio, and the estimate gap.

Camera-ready numbers, so the next person does not re-derive them:

| Incident | Task | Shape | All-in cost | Baseline | Ratio |
|---|---|---|---|---|---|
| 1 | T-4471 | 23 calls, 78k prefix, 10 rewrites | $3.4416 | $0.4416 | 7.8x |
| 2 | T-4390 | 18 calls, 40k prefix, step-down that never lands | $0.6480 billed vs $0.4920 receipted | — | 32% variance |
| 3 | T-4468 | 12 calls, 30k prefix, Haiku under a Sonnet floor | $0.0173 | $0.3120 (floored) | 18x cheaper, illegal |
| 4 | T-4512 | 34 calls, 95k prefix, 6 compaction rewrites | $2.0786 | $0.7106 | 2.9x |

## Changed in this pass

Incident 1 was revised after review: the root cause is stated once, as "the ledger key is the prefix hash alone, so it ignores every parameter that can invalidate the cache, namely model and effort"; no dwell time is now a contributing factor. Effort is tagged DOCUMENTED with URL and date, model is tagged UNVERIFIED with the brief's premise cited, and every figure is all-in (`$3.4416`, `7.8x`) rather than input-only. The alert no longer carries the estimate, and the 529 decoy is ruled out by fields rather than by timestamp.

## Changed in the following pass (Incidents 2–4)

- **Incident 3:** milestone 5 is finished and the incident now has one mechanism — the floor check evaluates the set of paths the engine *reports*, which is derived from the ticket text, not the set of files the agent edits. Trace lines carry `paths_reported` and `paths_edited`; the gap is visible only there, and the summary now reads `floor_tier_reported` / `floor_tier_edited` instead of the old `floor_tier`.
- **Incident 4:** two citations added — Pi's compaction threshold (`reserveTokens` 16,384, checked after tools finish) and Anthropic's cumulative-hash sentence. The Pi docs also document `session_compact` extension events, which **refutes the earlier claim that Pi emits no signal**. The root cause is now an unwatched signal, not an invisible one.
- Incidents 2–4: every alert and trace is marked **ILLUSTRATIVE** (constructed, not recorded), and each incident ends with "Where this incident simplifies reality".

## UNVERIFIED — do not present as fact

1. **`pi-model-staging`.** No source supplied, no observation. Incident 2 rests entirely on it. Observation plan is written into that incident (mock provider via `registerProvider`, request-body logging, no API key). Until it runs, the mechanism tag stays UNVERIFIED.
2. **`Jev injection report 2026`.** No source found. Not cited anywhere. Incident 3 gestures at prompt-shaped ticket text without it.
3. **Model-scoped caching.** The Anthropic API page does not say cache entries are tied to a model; it describes keys as a prompt hash and lists isolation by organization and workspace. `[DOCUMENTED: https://platform.claude.com/docs/en/build-with-claude/prompt-caching; read 2026-12-08]` The only support is Claude Code's "Each model has its own cache" and the brief's premise. Incident 1 does not depend on it — effort invalidation carries the rebuild.
4. **Pi 1.8.0 API surface.** `pi.registerProvider` and `pi.setModel` are unconfirmed against the installed package. Compaction *events* are documented (`session_before_compact` / `session_compact` / `session_compact_failed`) but only in the unversioned `latest` docs, so 1.8.0 support is unconfirmed. Pi is not installed in this environment at time of writing, so nothing was checked locally.
5. **`pi-model-staging`'s name.** Even the package identity is unconfirmed.

## Next steps

1. Run the Incident 2 observation probe; retag that incident's mechanism as OBSERVED or rewrite it as refuted.
2. Check the installed 1.8.0 package for `session_compact` in its event types, which decides whether Incident 4's fix is a subscription or a derivation.
3. Split `world-draft.md` into `interim/world/` (one file per incident, world split from incidents) — the submission wants a directory, and the draft is now 433 lines.
4. Write `interim/ADMISSION.md`, `interim/PLAYS.md`, and root `PREDICTIONS.md`. None exist yet.
5. Get the two missing sources from the user, or drop those aliases from SOURCES.md before submission.

## Notes for whoever continues

- Nothing in this repo has ever been run against a real provider. No API keys are stored in the repo; keys belong in a git-ignored `.env`.
- Every technical claim in the two files carries a tag. If you add one without a URL and date read, it will be the weakest line in the submission.
- Incident numbers follow the brief's list; the ids (`T-4471`, `T-4390`, `T-4468`, `T-4512`) and all person names are FICTIONAL.
