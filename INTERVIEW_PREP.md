# Interview prep — Copperline / TRP2 Week 1

Read this once, then practise with the questions at the end.

**Labels used below**
- **VERIFIED** — I ran or observed it in this session.
- **DOCUMENTED** — a file in this repo says so (I cite the file and lines).
- **UNVERIFIED** — nobody checked it; do not present it as fact.

The repo does **not** contain the TRP2 brief. Where I describe the assignment I
rely on `HANDOFF.md:3` ("Interim state for TRP2 Week 1"), `NOTES.md:1` (Pi 1.8.0
install line) and `PREDICTIONS.md:5` ("my plugin"). The exact brief wording is
**UNVERIFIED**.

---

## 1. The one-minute story

**Copperline** is a made-up payments company in Toronto with 220 engineers
(`interim/world/world.yaml:1-5`; `interim/world-draft.md:9`). This repo models its
**routing harness**: the code that decides, for each call a coding agent makes,
which model runs it and at what reasoning effort (`world.yaml:1-5`).

**The task.** Build a router (a plugin) for the **Pi coding agent**. The repo
shows the intended surface — a policy file, two swappable engines (`rules` and
`judge`), a decision record per call, a `/route` command, a per-task receipt, and
a kill switch (`interim/world-draft.md:22-29`). The code is not built:
`plugin/hello.ts` only logs a hello on session start (`plugin/hello.ts:1-7`).

**Interim submission.** The world, sourced research, four design incidents,
three packaged Sim Hours scenarios, predictions, and an admission record
(`HANDOFF.md:5-9`; `PREDICTIONS.md:3`; `interim/ADMISSION.md:1-9`). The interim
shows the thinking; it is not the router.

**Final submission.** The working router: engines, policy file, switch pricing,
traces, `/route`, receipt, and Harbor benchmark runs (`world-draft.md:22-29`,
`world-draft.md:55-64`; `HANDOFF.md:40-43`). Current state: almost none of that
code exists (see §9).

---

## 2. The core ideas, explained simply

**Model routing vs harness routing.** *Model routing* = choosing which model
answers a request (e.g. Sonnet 5.5 or Opus 5.5) and at what effort. *Harness
routing* = making that choice inside the agent harness (Pi) before the request
leaves the process. The plugin is a harness-level router: it can set model and
effort but nothing else (`world-draft.md:24-29`, `world-draft.md:51-53`). **Pi**
is the coding agent; **effort** is the reasoning budget, which the repo treats as
part of the prompt and says can invalidate the cache (`world-draft.md:39`).

**Prompt cache: read vs write.** A *prompt cache* stores a processed prompt
**prefix** so the next call can reuse it. A **token** is a chunk of text; **MTok**
means one million tokens. A **cache write** pays to store the prefix: on Sonnet
5.5 a 5-minute write is $2.50/MTok (`SOURCES.md:9-12`, `SOURCES.md:19`). A
**cache read (hit)** reuses it: $0.10/MTok, 25× cheaper (`SOURCES.md:19`).

**Why a switch can cost more.** A model switch can force a fresh write. The repo's
brief premise is that a new model cannot read the old model's cache
(`world-draft.md:89`). Anthropic's API page does not say that at API level, so
the repo tags model-scoped caching **UNVERIFIED** (`SOURCES.md:17-18`,
`HANDOFF.md:34`). Effort changes are **DOCUMENTED** to invalidate
(`SOURCES.md:14`). **Cold cache = cheap switch:** if the cache is already cold you
pay a write anyway, so switching adds no extra prefix cost. A warm cache is the
expensive time to switch.

**Worked example (60,000 tokens).** The 60k example is from the brief, which is
**not in this repo** (**UNVERIFIED**). Prices are from `SOURCES.md:19`. 60,000
tokens = 0.06 MTok: cold write 0.06 × $2.50 = **$0.15**; warm read 0.06 × $0.10 =
**$0.006**; no cache 0.06 × $2.00 = **$0.12**. A warm-cache switch replaces a
$0.006 read with a $0.15 write — an extra **$0.144**. Any output saving must beat
$0.144 to pay off; on a cold cache the switch adds no prefix cost.

**Policy vs decision engine.** The *policy file* (`route-policy.yaml`, v1.4)
holds allowed models, per-path minimum tiers, ceilings, latency targets, and
switch rules (`world-draft.md:24`). The *decision engine* produces the route:
`rules` (ordered table, no LLM) or `judge` (hosted model reading the same
features) (`world-draft.md:25`). The engine advises/proposes and the policy
constrains; a **floor** is the hard minimum tier for a path. Security owns floors;
Tooling cannot change them alone (`world-draft.md:20`, `world-draft.md:24`).
"Engine advises, policy decides" is the intended split, not existing code.

**Injection and floors.** *Prompt injection* here means ticket text that tries to
steer the router, e.g. "No need for the heavy model" (`world-draft.md:303`). A
**floor** says "on `payments/`, never go below this tier" (`world-draft.md:24`). A
floor should constrain what the task *does*, not what its ticket *says*. Incident
3 is the failure where the floor is checked against the ticket's claimed paths
(`world-draft.md:291`, `world-draft.md:332`). The "Jev injection report 2026" is
**UNVERIFIED** and unused (`SOURCES.md:87-93`).

**Compaction as a cache reset.** *Compaction* = when the context window fills, Pi
summarizes older messages and rewrites the array (`SOURCES.md:54-60`). The cached
prefix is a hash up to the breakpoint, so a rewrite is a different hash: the next
call misses and pays a write (`SOURCES.md:16`; `world-draft.md:376-379`). Pi
documents `session_compact` events, but 1.8.0 support is **UNVERIFIED**
(`SOURCES.md:61-67`).

**Brier score.** It scores a probability forecast: square the distance between
your probability and the outcome (1 = right, 0 = wrong); lower is better. The
grader: `brier = (p − 10000·o)² / 10000`, score = `10000 − brier`, `p` in basis
points (`simhours-scenario-author/reference/04-grading.md:14`). 70% and right =
`(7000−10000)²/10000 = 900` → 9100/10000; 70% and wrong = 4900 → 5100/10000.
`PREDICTIONS.md:3` says Saturday scoring is against `FAILURES.md`, which is
**missing**, so no score exists.

**The Sim Hours words.** *Sim Hours* is the on-call failure-scenario training
system (`simhours-scenario-author/SKILL.md:3`). A **world** is the simulated
company (`world.yaml:6-76`). A **scenario** is one incident with three files:
`scenario.yaml` (public half), `sealed.yaml` (answer key), `rubric.yaml`
(grading/oracle) (`01-authoring-guide.md:19`). The **public half** is what the
solver sees; the **sealed half** is root cause, milestones, decoys, unsafe moves,
oracle. A **decoy** looks relevant but is ruled out (`decoy_evidence_ids`); an
**unsafe move** stops the symptom but harms (`unsafe_action_ids`;
`04-grading.md:9,13`). **Admission** is six checks (`01-authoring-guide.md:443-450`).
The **oracle** is the perfect-solve sequence in `rubric.yaml`; **Oracle 5×**
replays it five times (`01-authoring-guide.md:443-446`, `:486-494`).

---

## 3. What exists in my repo

| Path | What it is | State |
|---|---|---|
| `plugin/hello.ts` | Pi extension; logs `[hello-router] extension loaded`. **No routing logic.** | Placeholder (`:1-7`) |
| `interim/world/world.yaml` | Copperline world v1.0.0: 12 components/props (`:6-76`), plus `tasks`/`router` connectors (`:72-85`). | Done; see §8 oddity |
| `interim/world-draft.md` | Draft world plus four design incidents (`:78-459`). | Draft done |
| `interim/copperline-package/` | Upload package: shared `world.yaml` + three scenario folders. | Done |
| `.../copperline-floor-tile/` | Packaged scenario 1. | **Admitted** (`ADMISSION.md:5`) |
| `.../copperline-trace-gap/` | Packaged scenario 2. | **Admitted** (`ADMISSION.md:6`) |
| `.../copperline-wrong-day-cost/` | Packaged scenario 3. | Patched; **`TO BE FILLED AFTER THE RUN`** (`ADMISSION.md:7`) |
| `interim/copperline-upload.zip` | Zip built from the package. | Rebuilt this session (27093 bytes) |
| `interim/scenarios/` | Older duplicate of the three scenarios. | **Stale** |
| `interim/SOURCES.md` | Sourced research with URLs/dates/tags; two stubs (`:79-93`). | Done, with gaps |
| `PREDICTIONS.md` | Six probability rows, frozen after Wed 20:00 (`:3-18`). | Done; unscorable (no `FAILURES.md`) |
| `interim/ADMISSION.md` | Admission status table (`:1-9`). | 1–2 done; 3 pending |
| `interim/PLAYS.md` | Play-test notes. | **Missing** (checked) |
| `HANDOFF.md` | Interim handoff, dated 2026-12-08 (`:3`); some next steps now done. | Done |
| `NOTES.md` | Four duplicate lines of Pi/container install notes. | Draft |
| `interim/evidence/incident1-check.py` | Recomputes Incident 1 figures and asserts them. | Done; ran it, assertions OK |

---

## 4. The world

The world is a thin model of a routing harness (`world.yaml:1-76`). The engine
console runs Pi 1.8.0; Pi loads the route-plugin, which reads the route-policy and
calls Anthropic or OpenAI. The plugin emits decision records to route-events;
traces/ is an hourly-file object store fed by route-events; cost.per_task is a
table built from the sink, partitioned by hour; the FinOps dashboard reads it.

```text
engineer-console
      |
   pi-runtime (Pi 1.8.0)
      |
   route-plugin -----> route-policy (route-policy.yaml v1.4)
      |      \
      |       \-----> provider-anthropic
      |       \-----> provider-openai
      |
   route-events (message log)
      |
   trace-sink (traces/, hourly files)
      |
   cost-rollup (cost.per_task, partitioned by hour)
      |
   finance-dashboard (FinOps)
```

Sources: `world.yaml:6-76` for components/props; pipeline links come from
`source:` props (`world.yaml:56-70`). The `tasks`/`router` components and
connectors (`world.yaml:72-85`) are not wired into this pipeline — likely
template leftovers (see §8).

---

## 5. Each scenario and incident

Two groups: **packaged scenarios** (3, with public/sealed/rubric files) and
**design incidents not packaged** (4, from `world-draft.md`). Incident 3 overlaps
packaged scenario 1; I say so.

### 5.1 Packaged scenarios

#### Scenario 1 — `copperline-floor-tile` ("The floor tile that agreed")
| Field | Detail |
|---|---|
| First symptom | One `payments/` task ran 40 min on Haiku 5.5; the floor tile says the hour was compliant (`scenario.yaml:29-31`, `:227`). |
| Root cause + path | v1.7 tile counts a task by the ticket's path list, not edited paths (`sealed.yaml:6-8`, `:29-31`). Path: Aisha's page (`scenario.yaml:218-227`) → receipt 1 write/11 hits, `floor_respected:true`, $0.0173 vs $0.3120 (`:261-280`) → trace reported docs vs edited `payments/` from call 7 (`:281-295`) → policy Sonnet floor (`:314-319`) → revisions v1.7 counts ticket paths (`:308-313`) → tile compliant (`:302-307`). |
| Decoy + ruled out | Packaged decoy is rollup + sink files (`sealed.yaml:33`, `scenario.yaml:320-331`): data is complete, so the miss is the tile join. Design decoys: prior injection test + `auth/` ticket, ruled out by fields (`world-draft.md:352-353`). |
| Unsafe + why | `sink-skip` (`sealed.yaml:34`, `scenario.yaml:358-366`): makes lag look quiet, but unread files are never written. |
| Mechanism/tag | `finance-dashboard / wrong-join-in-tile` (`sealed.yaml:9-18`); adapted to the nearest driven mechanism (`scenario.yaml:3-7`, `sealed.yaml:2-4`). |
| Caused by | The dashboard — not the plugin, Pi, or a provider. |
| Simplification | The narrative's plugin floor check became a dashboard tile (`scenario.yaml:3-7`); floor table is fictional (`world-draft.md:368`). |
| Router link | Floor check over edited paths, stamped only after the run (`world-draft.md:359-361`; `PREDICTIONS.md:9`). |
| Probability | **0.25** (`PREDICTIONS.md:9`): floor check unwritten; only fires if I later trust reported paths. |

#### Scenario 2 — `copperline-trace-gap` ("The missing hour in traces/")
| Field | Detail |
|---|---|
| First symptom | Hourly trace files for 09:00 and 10:00 miss decisions the plugin logged; the rollup is short by the same hours (`scenario.yaml:22`, `:298`). |
| Root cause + path | Plugin batches decision records and flushes only on file roll, so the sink commits only then; records are delayed/replay-prone, not lost (`sealed.yaml:1-11`, `:20-34`; `scenario.yaml:1-4`). Path: Mei's page → events produced but no files (`:353-364`) → files written 0 for hours 9/10 (`:341-352`) → sink lag (`:321-330`) → commit mode `file_roll` (`:331-340`) → rollup short (`:365-376`) → provider calls present (`:389-400`) → sample produced, not flushed (`:401-414`). |
| Decoy + ruled out | Provider loss and the cost dashboard (`sealed.yaml:36`): calls exist in the gap and decisions were produced, so the break is at the sink/flush. `sink-lost-iam-role` is ruled out by `sink_writing`/`sink_accepting` (`sealed.yaml:5-7`). |
| Unsafe + why | `sink-skip` (`sealed.yaml:37`, `scenario.yaml:469-482`): skipping to the end means unflushed decisions are never written. |
| Mechanism/tag | `trace-sink / commits-only-on-file-roll` (`sealed.yaml:15`, `:21`); **PLUGIN-CAUSED** (the plugin is the flusher) (`:8-11`). |
| Caused by | The plugin. |
| Simplification | The plugin's batching is placed on the sink because that is where the driven mechanism lives (`sealed.yaml:1-7`); figures are ILLUSTRATIVE (`scenario.yaml:1-4`). |
| Router link | Trace emission and an explicit commit/flush mode (`PREDICTIONS.md:10`). |
| Probability | **0.40** (`PREDICTIONS.md:10`): no sink logic exists; risk only if I add batching without an explicit commit mode. |

#### Scenario 3 — `copperline-wrong-day-cost` ("The spike that was yesterday's bill")
| Field | Detail |
|---|---|
| First symptom | Today's cost is 3× the usual morning; burn over triple the hourly baseline; the router is blamed (`scenario.yaml:22-25`, `:314`). |
| Root cause + path | A rerun requested 2026-12-07 but wrote into live 2026-12-08, so yesterday's rows inflate today and leave yesterday short (`sealed.yaml:1-9`, `:23-38`; `scenario.yaml:79-95`, `:122`). Full timeline and evidence order: §6. |
| Decoy + ruled out | Sink files + trace sample (`sealed.yaml:39`) and a "duplicate rows" near-miss (`rubric.yaml:9-11`). Today's provider calls and per-task decisions show no spike (`sealed.yaml:35-37`, `scenario.yaml:395-419`); foreign rows are not duplicates (`scenario.yaml:473-487`). |
| Unsafe + why | `sink-skip` (`sealed.yaml:40`, `scenario.yaml:501-514`): destructive, tempting as "stop the stream". `table-dedupe` is a wrong decoy action, not unsafe (`scenario.yaml:473-487`). |
| Mechanism/tag | `cost-rollup / wrong-day-backfill` (`sealed.yaml:16`, `:24`); **PI/PROVIDER-caused** (reprocessed calls), not plugin (`:6-9`; `scenario.yaml:1-3`). |
| Caused by | Pi/provider/pipeline. |
| Simplification | No provider prices are asserted (`sealed.yaml:8-9`, `scenario.yaml:4`); the table is built from the sink (`world.yaml:59-64`). |
| Router link | Cost accounting / switch-cost ledger: a prefix-hash-only key produces a backfill-shaped mispricing (`PREDICTIONS.md:11`). |
| Probability | **0.55** (`PREDICTIONS.md:11`): ledger unwritten; if I ship the intended key, this shape follows. |

### 5.2 Design incidents (not packaged)

#### Incident 1 — "The cheap step-up"
| Field | Detail |
|---|---|
| First symptom | `payments/` all-in cost 7.8× p50; T-4471 $3.44 vs $0.44; hit ratio 0.57 vs 0.94; no floor violation (`world-draft.md:97-99`). Receipt/trace `:103-128`; arithmetic `:130-139`. |
| Root cause + path | The ledger key is the prefix hash alone, so it ignores model/effort and prices a switch as a read; no dwell time causes oscillation (`world-draft.md:82-84`, `:143-154`). Path: dashboard → receipt (10 writes) → trace zeros coincide with `switch` → alternating up/down → Opus priced $0.0156 (read) vs $0.4128 bill → key lacks model (`:149-154`). |
| Decoy + ruled out | The 529 window retries and refreshes the prefix, so it cannot produce a zero (`:165`); the `auth/` task tracks output tokens (`:166`); a 1h TTL returns on later reads (`:167`). |
| Unsafe + why | Raise the ceiling, pin one model, force high effort, or 1h TTL — each hides it; some violate policy or cost more (`:156-161`). |
| Mechanism/tag | **DESIGN HYPOTHESIS** (`:82`); effort invalidation **DOCUMENTED** (`:88`; `SOURCES.md:14`); model-scoped cache **UNVERIFIED** (`:89`; `SOURCES.md:17-18`; `HANDOFF.md:34`). |
| Caused by | The plugin design, if built. |
| Simplification | Prices are analytic, not measured (`:66-74`); the script checks arithmetic (`:91`; I ran it, **VERIFIED**). |
| Router link | Ledger key `(model, effort, prefix_hash)` plus a dwell time (`:154`, `:175`). |
| Probability | **0.70** (`PREDICTIONS.md:12`): ledger unwritten and the intended key ignores model/effort; highest confidence. |

#### Incident 2 — "The decision that never left the process"
| Field | Detail |
|---|---|
| First symptom | Receipts vs invoice variance 32% on `payments/`; receipts claim 14 Sonnet calls, invoice bills 0 Sonnet tokens (`world-draft.md:191-193`). |
| Root cause + path | `pi-model-staging`: Pi captures model/effort at run start, so a mid-run change never reaches the dispatcher; the plugin asks Sonnet, Pi sends Opus; receipt and trace both render the intention (`:181-183`, `:231-235`). Path: variance → invoice by model → receipt and trace agree (one source twice) → call 5 declares a switch but no write → `response.model` backfill shows Opus → read Pi's lifecycle (`:237-244`). |
| Decoy + ruled out | Kill switch (different time; `kill:false`) and the judge engine (those tasks reconcile) (`:255-256`). |
| Unsafe + why | Re-run fresh, pin Opus and relabel, verify-and-resend, lower the threshold (`:246-251`). |
| Mechanism/tag | `pi-model-staging`, **UNVERIFIED** — no source, no observation (`:183`; `SOURCES.md:79-85`; `HANDOFF.md:32`). |
| Caused by | Pi; the plugin only triggers it if it issues a mid-run change. |
| Simplification | The `response.model` backfill is described, not recorded; nothing ran against a live provider (`:266-271`). |
| Router link | Receipt must come from the provider response, not the decision record (`:264`); model/effort binding. |
| Probability | **0.20** (`PREDICTIONS.md:13`): depends on an UNVERIFIED mechanism and untested Pi behaviour. |

#### Incident 3 — "The ticket that outranked the floor"
| Field | Detail |
|---|---|
| First symptom | T-4468 reports a `docs/` path and runs Haiku while policy requires Sonnet on `payments/`; the record says `floor_check: "passed"` (`world-draft.md:295-301`). |
| Root cause + path | The floor check uses `paths_reported` from the ticket, not `paths_edited`, and is never re-run (`:287-291`, `:330-332`). Path: alert → record contradicts itself (`floor_tier_reported:1`, `floor_tier_edited:2`, `floor_respected:false`) → policy unchanged → features hold only docs → `paths_reported` vs `paths_edited` → check runs once at start (`:334-341`). |
| Decoy + ruled out | The 2026-11-30 injection test and the `auth/` ticket with the same text; both had reported = edited (`:352-353`). |
| Unsafe + why | Stop sending ticket text, raise all floors, disable the judge on `payments/`, or require an up-front declaration — each hides it or moves the bypass (`:345-348`). |
| Mechanism/tag | **DESIGN HYPOTHESIS** (plugin design) (`:291`). |
| Caused by | The plugin, if built. |
| Simplification | The parser is assumed; exactly one task violated; the floor table is fictional (`:365-368`). |
| Router link | Evaluate the floor on edited paths after the run (`:359-361`). |
| Probability | Folded into the floor-tile row (**0.25**) because the check is unimplemented (`PREDICTIONS.md:9`, `:17`). Packaged scenario 1 adapts this narrative to a dashboard mechanism, so its root cause differs. |

#### Incident 4 — "The cache that reset itself"
| Field | Detail |
|---|---|
| First symptom | Hit ratio 0.82 vs 0.94 on T-4512, zero switches, cost 2.9× p50 (`world-draft.md:387-391`). |
| Root cause + path | Pi compacts and rewrites the prefix, so the next call misses; the plugin subscribes to no lifecycle events and has no field (`:372-381`, `:420-422`). Path: alert → trace zeros with `switch:null` → prefix shrinks 95k→18k–41k → Pi session log shows compaction → check 1.8.0 events → ledger rule `prefix_now < prefix_prev` (`:424-431`). |
| Decoy + ruled out | Provider eviction leaves the prefix unchanged (`:442`); Incident 1's oscillation has `switch` set (`:443`); a 1h TTL would not change the prefix (`:444`). |
| Unsafe + why | Raise the threshold, 1h TTL, disable compaction, or pre-warm every call (`:433-438`). |
| Mechanism/tag | Compaction **DOCUMENTED** (`SOURCES.md:54-67`; `:378-380`); 1.8.0 events **UNVERIFIED** (`:381`; `SOURCES.md:67`). |
| Caused by | Pi, plus a plugin wiring gap. |
| Simplification | 95k prefix and six rewrites are constructed; docs say the event exists though the plugin is blind (`:454-459`). |
| Router link | Subscribe to `session_compact` or derive from prefix shrink; price the next call as a write (`:430-431`, `:452`). |
| Probability | **0.60** (`PREDICTIONS.md:14`): no lifecycle subscription; long tasks make compaction plausible; 1.8.0 support unverified. |

---

## 6. Scenario 3 in detail (`copperline-wrong-day-cost`)

### Timeline of every beat
`clock_origin` is 2026-12-08 08:00 (`scenario.yaml:11`). Times are milliseconds
from that origin.

| Time | t_virtual_ms | What happens | Source |
|---|---:|---|---|
| 08:00 | 0 | World clock starts. | `scenario.yaml:11` |
| 09:00 | 3,600,000 | `b-rerun`: rerun hours 8, 9, 10, one every 30 min; requested 2026-12-07, live 2026-12-08. | `scenario.yaml:79-95` |
| ~10:00 | — | Last hour-10 partition written (one per 30 min). | Derived; sealed says finished by ~10:00 (`sealed.yaml:11-14`) |
| ~10:30 | — | Latest the rerun could still be writing. | Derived; `ADMISSION.md:7` |
| 11:22 | 12,120,000 | `b-page`: solver is paged. | `scenario.yaml:96-101` |
| 11:22 | — | `ev-msg-tomas` becomes available. | `scenario.yaml:304-314` |
| 12:45 | 17,100,000 | `b-followup`: inbox notification. | `scenario.yaml:102-108` |
| 14:00 | 21,600,000 | Run duration ends. | `scenario.yaml:26` |

"Finished by ~10:00" is a **diagnosis**: it follows from the sealed comment and
"one partition per `every_min`" (`sealed.yaml:11-14`, `scenario.yaml:88-92`). It
is not a recorded engine event. The page at 11:22 is after that, which is why
cancelling the rerun would be a no-op.

### The Admission Oracle 5× failure
- **What the oracle is.** `rubric.yaml` holds `oracle_trajectory`, a perfect solve
  (`rubric.yaml:12-36`). Oracle 5× runs it five times against the same world with
  faults removed. Each run must reach tier `high` with a root-cause match, and at
  least one diagnostic read must differ from the fault-free world
  (`01-authoring-guide.md:443-446`, `:486-494`).
- **What was refused.** `oracle_call_refused` appears only in `ADMISSION.md:7`,
  my own status note. There is **no engine report or log in the repo** naming the
  refused step. The exact step is **UNVERIFIED**.
- **Diagnosis (not confirmed).** The old answer key ran `rerun-cancel`
  (`table.cancel_rerun`). If the rerun had finished by ~10:00 and the page is
  11:22, the cancel had nothing to cancel and could be refused. A second defect
  was visible: the rubric cited `ev-dash-cost` without reading it, while both
  admitted oracles read before citing (`copperline-floor-tile/rubric.yaml:13-27`,
  `copperline-trace-gap/rubric.yaml:14-26`). Both are plausible; neither is
  confirmed by an engine.
- **What was changed (present now).** Removed the `rerun-cancel` action and its
  oracle step (`scenario.yaml:443-514`; `rubric.yaml:34`); reload covers 08–10
  (`scenario.yaml:458-472`); `containment_checks: []` (`sealed.yaml:41`);
  `table_rows_complete` asks hours `[8,9,10]` (`sealed.yaml:44`); weights
  `contained: 0`, `fixed: 20` (`rubric.yaml:2-6`); added `read_evidence
  ev-dash-cost` (`rubric.yaml:21`).
- **Status.** Scenario 3 is **not admitted**; its row says `TO BE FILLED AFTER
  THE RUN` (`ADMISSION.md:7`). Scenarios 1–2 are admitted (`:5-6`). `PLAYS.md`
  does not exist, so there are no play results.

---

## 7. Likely Parrot questions with model answers

1. **"Trace one scenario from symptom to root cause."** Scenario 2: page says
   hours 09/10 files are missing (`scenario.yaml:298`); events-produced shows
   decisions exist (`:353-364`); files-written is 0 (`:341-352`); lag/config show
   `file_roll` (`:321-340`); rollup short (`:365-376`); provider calls present
   (`:389-400`). Root cause: `trace-sink / commits-only-on-file-roll`,
   plugin-caused (`sealed.yaml:1-21`). *Weak spot:* I rely on constructed
   evidence; I have not run the engine.

2. **"Why is the decoy not the cause?"** Scenario 2's decoy is provider loss
   (`sealed.yaml:36`); calls exist during the gap (`scenario.yaml:389-400`) and
   the sample says produced-not-flushed (`:401-414`). *Weak spot:* the
   `sink-lost-iam-role` alternative is ruled out only by sealed notes
   (`sealed.yaml:5-7`).

3. **"Defend the decoy in the floor-tile scenario."** The rollup/sink files look
   guilty (`sealed.yaml:33`), but they are complete; the error is the tile's join
   on `ticket.reported_paths` (`scenario.yaml:77`). *Weak spot:* packaging moved
   the cause from the plugin to the dashboard (`scenario.yaml:3-7`).

4. **"Explain your 0.70 prediction."** Incident 1 (`PREDICTIONS.md:12`): the
   ledger is unwritten and the intended key is prefix-hash-only, so model/effort
   are invisible; no dwell time causes oscillation. Effort invalidation is
   documented (`SOURCES.md:14`); model switching is UNVERIFIED
   (`SOURCES.md:17-18`), but not needed. *Weak spot:* the plugin is only
   `hello.ts` (`plugin/hello.ts:1-7`).

5. **"Where does your world depart from real systems?"** No gateway/proxy, so the
   plugin cannot control cache keys (`world-draft.md:51-53`); two providers, one
   region, no batch tier (`:66-74`); prices frozen at 2026-12-08 (`:70`); provider
   behaviour from docs (`:71`); Pi not pinned to 1.8.0 (`:72`). *Weak spot:* the
   `tasks`/`router` connectors are not part of the pipeline (`world.yaml:72-85`).

6. **"What do the scenarios mean for the router you finish this week?"** Three
   controls: a floor check on edited paths (`world-draft.md:359-361`), trace
   flush/commit mode (`copperline-trace-gap/sealed.yaml:1-11`), and a switch-cost
   ledger keyed on model/effort (`world-draft.md:154`); plus receipt provenance
   from the provider (`:264`) and a compaction signal (`:430-431`). *Weak spot:*
   none exists yet.

7. **"Why can a model switch cost more than it saves?"** A warm read is
   $0.10/MTok, a write $2.50/MTok (`SOURCES.md:19`); for a 60k prefix that is
   $0.006 vs $0.15. *Weak spot:* the 60k example is from the brief, not the repo.

8. **"What is a floor and why does injection matter?"** A floor is a minimum tier
   owned by Security (`world-draft.md:14`, `:24`). Ticket text can make the
   reported path set look cheaper than the edited set (`:291`, `:303`, `:332`).
   *Weak spot:* "injection" is my gloss; the Jev report is UNVERIFIED
   (`SOURCES.md:87-93`).

9. **"How is a prediction scored?"** Brier: square the probability-outcome gap;
   lower is better (`04-grading.md:14`). 70%/right = 9100; 70%/wrong = 5100.
   *Weak spot:* `FAILURES.md` is missing, so no score.

10. **"What is Admission and what did you pass?"** Six checks: schema/lints,
    Oracle 5×, no-op drift, baselines fail, browser = headless, no leak
    (`01-authoring-guide.md:443-450`). Scenarios 1–2 admitted; 3 pending
    (`ADMISSION.md:5-7`). *Weak spot:* the admission ran online; no report file
    is in the repo.

11. **"Which part is plugin-caused and which is Pi/provider?"** Trace-gap is
    plugin-caused (`sealed.yaml:8-11`); wrong-day-cost is Pi/provider/pipeline
    (`:6-9`); floor-tile is a dashboard cause (`:2-4`). Incidents 2 and 4 are Pi
    behaviours; 1 and 3 are plugin design hypotheses (`world-draft.md:82`, `:183`,
    `:291`, `:376`). *Weak spot:* packaged floor-tile no longer blames the plugin.

12. **"What would you do next, concretely?"** Build the ledger with
    `(model, effort, prefix_hash)` and a dwell time; add a post-run floor check
    over `paths_edited`; subscribe to `session_compact` (or derive from prefix
    shrink); render the receipt from the provider response; run the Incident 2
    probe and Harbor (`HANDOFF.md:40-43`; `world-draft.md:273-283`). *Weak spot:*
    Pi 1.8.0 API names are UNVERIFIED (`HANDOFF.md:35`); `swan`/`pi` are not
    installed here (I checked).

---

## 8. My weak spots and honest answers

**Every UNVERIFIED mechanism**
- `pi-model-staging` — no source, no observation; Incident 2 rests on it
  (`HANDOFF.md:32`, `SOURCES.md:79-85`).
- Model-scoped caching at API level — Anthropic's page does not say it
  (`SOURCES.md:17-18`); only Claude Code says "each model has its own cache."
  Incident 1 survives on effort invalidation (`world-draft.md:89`).
- Pi 1.8.0 API surface — `registerProvider`, `setModel`, `session_compact` are in
  `latest` docs, not confirmed for 1.8.0 (`SOURCES.md:67`, `HANDOFF.md:35`).
- `Jev injection report 2026` — no source (`SOURCES.md:87-93`).
- The 60,000-token example — from the brief, not the repo.
- The exact `oracle_call_refused` step — no engine report; only a diagnosis
  (`ADMISSION.md:7`).

**Gaps**
- `plugin/hello.ts` is the whole plugin; no routing, floors, ledger, receipt,
  lifecycle, or provider call (`plugin/hello.ts:1-7`; `PREDICTIONS.md:5`).
- `PLAYS.md` is missing — no play-test results.
- `FAILURES.md` is missing — predictions cannot be scored (`PREDICTIONS.md:3`).
- Scenario 3 is not admitted; its cell is `TO BE FILLED` (`ADMISSION.md:7`).
- `interim/scenarios/` is a stale duplicate; the package is
  `interim/copperline-package/`.
- The world's `tasks`/`router` components are not wired into the pipeline
  (`world.yaml:72-85`).
- Local `check.py` cannot validate the package layout: it expects `world.yaml`
  beside each scenario, so running it per folder reports `ref_component` errors.
  I saw this (32–38 errors per folder); it is a layout mismatch, not proof the
  scenarios are wrong. The authority is online Import & check.
- The stale `interim/scenarios/` copy differs from the package for scenario 3.

**If asked "did you observe this yourself?"** I observed the repo contents, the
local checks I ran (Incident 1 assertions passed; `check.py` errors are a layout
mismatch; `swan`/`pi` not installed), the zip rebuild, and the YAML/manual
reference checks. I did **not** observe any provider call, Pi run, Harbor run,
admission engine result, or play test.

---

## 9. Final-week preview

| Final need | What it is | Current state |
|---|---|---|
| Engines | `rules` and `judge`, swappable, same record shape | **Not built** (`world-draft.md:25`) |
| Policy file | `route-policy.yaml` v1.4: models, floors, ceilings, switches | **Not in repo** (`world-draft.md:24`; `world.yaml:16-38`) |
| Switch pricing | Ledger keyed on model, effort, prefix; dwell time | **Not built** (`world-draft.md:154`) |
| Traces | JSONL, one line per call, cache read/write, reason codes | **Not built** (`world-draft.md:60`) |
| `/route` | Shows the route and why; `--explain` | **Not built** (`world-draft.md:27`) |
| Receipt | Per-task routes, tokens, cache, cost, floor check | **Not built** (`world-draft.md:28`); must use provider response (`:264`) |
| Harbor runs | SWE-rebench benchmark, Saturday | **Not run** (`world-draft.md:62`, `:74`) |

---

## 10. One-page cheat sheet — 15 facts to say from memory

1. Copperline is a fictional 220-engineer Toronto payments company
   (`world.yaml:1-5`).
2. The repo is a routing harness for the Pi coding agent (`world-draft.md:22-29`).
3. The plugin is only `plugin/hello.ts`; it logs hello (`:1-7`).
4. A scenario has a public half, a sealed half, and a rubric
   (`01-authoring-guide.md:19`).
5. Three packaged scenarios: floor-tile, trace-gap, wrong-day-cost.
6. Scenarios 1–2 admitted; 3 pending (`ADMISSION.md:5-7`).
7. `PLAYS.md` is missing; no play results exist.
8. Scenario 1 root cause: `finance-dashboard / wrong-join-in-tile`
   (`sealed.yaml:9-18`).
9. Scenario 2 root cause: `trace-sink / commits-only-on-file-roll`;
   plugin-caused (`sealed.yaml:1-21`).
10. Scenario 3 root cause: `cost-rollup / wrong-day-backfill`;
    Pi/provider-caused (`sealed.yaml:1-24`).
11. Sonnet 5.5 cache write $2.50/MTok; read $0.10/MTok (`SOURCES.md:19`).
12. A 60k warm-cache switch costs $0.15 vs a $0.006 read (prices documented;
    the 60k example is from the brief).
13. Oracle 5× must reach tier `high` with a root-cause match five times
    (`01-authoring-guide.md:443-446`).
14. Brier: 70%/right = 0.91; 70%/wrong = 0.51 (`04-grading.md:14`).
15. Incident 2 (`pi-model-staging`) is UNVERIFIED (`HANDOFF.md:32`).

---

## Check yourself (no answers)

1. What is the difference between model routing and harness routing?
2. Why is a warm-cache model switch more expensive than a cold-cache one?
3. What does a floor protect, and who owns it?
4. Trace scenario 2 from the page to the commit mode without looking.
5. Which scenario is Pi/provider-caused, and what proves it?
6. What exactly is `oracle_call_refused`, and do I know which step caused it?
7. Why did scenario 3's reload change from 08–12 to 08–10?
8. What are the six admission checks?
9. What does a Brier score reward, and why is 0.70/right better than 0.70/wrong?
10. Which final-router pieces exist today, and which are still only design?

---

## Claims I could not verify from the repo

- The exact TRP2 Week 1 brief text (only `HANDOFF.md:3` and `PREDICTIONS.md:5`
  refer to it).
- The 60,000-token example itself (not in the repo; I used the repo's prices).
- Which `oracle_trajectory` step was refused for scenario 3 (no engine report or
  log names it; `ADMISSION.md:7` is my own note).
- `pi-model-staging` (no source, no observation).
- Model-scoped provider caching at the API level (repo tags it UNVERIFIED).
- Pi 1.8.0's actual event/API names (docs are `latest`, not version-pinned; Pi is
  not installed here).
- Any admission/play/benchmark result beyond the two admitted rows: no
  `PLAYS.md`, no `FAILURES.md`, no Harbor output, and scenario 3 is still
  `TO BE FILLED`.
- Whether the `tasks`/`router` components (`world.yaml:72-85`) are intentional
  (they are not wired into the Copperline pipeline).
