# Copperline — draft world (interim)

Status: draft for `interim/world/`. Tags: **FICTIONAL** = invented company detail; **DOCUMENTED** / **OBSERVED** / **UNVERIFIED** = technical claim status from Step 1.

---

## 1. People and owners

All names and org details below are **FICTIONAL**. The org shape (220 engineers, Toronto payments company) is from the brief.

| Who | Owns | Accountable for |
|---|---|---|
| **Tooling team** — Mei Okonkwo (lead), Dan Reyes | Pi 1.8.0 and the routing plugin | The plugin, its tests, the price table, the decision engines, traces |
| **Security** — Aisha Bello (appsec lead) | Policy floors for `payments/` and `auth/` | Minimum tier per path; no route below floor without a signed exception |
| **FinOps** — Tomas Lindqvist | Cost dashboard, monthly budget | Budget ceilings, cost-per-task reporting, cache-hit trend |
| **Platform SRE on-call** — rotating, 8 engineers | Pager | Paged for: budget burn > 3x hourly baseline, cache-hit ratio collapse, provider 5xx/latency breach, kill switch engaged |
| **Payments engineer** — Priya Raman | `payments/ledger` services | The person who complains when routing makes her day worse |
| **Auth engineer** — Sam Oyelaran | `auth/` token services | Same, for auth |

Escalation: SRE pages Tooling; Tooling cannot change a Security floor — only Security can.

## 2. The plugin as responders see it

- **Policy file** — `route-policy.yaml`, **v1.4**, owner Tooling, co-signed Security + FinOps. Readable by a non-engineer: allowed models, per-path minimum tier, cost ceiling per task, latency target, step-up/step-down/no-switch rules. **Review rule:** any change to a path floor needs Security approval in the PR; any change to a ceiling needs FinOps; Tooling cannot self-approve either.
- **Two engines, swappable:** `rules` (no LLM — ordered table over path, diff size, test presence, prior failure) and `judge` (hosted decision model reading the same features). Selectable per run; both emit the same record shape.
- **Decision record** — one JSON object per LLM call: policy version, price-table version, engine, features, chosen model + effort, reason codes, engine confidence.
- **`/route`** — slash command. Shows the route for the next task and why; `--explain` prints the reason codes.
- **Receipt** — per task: routes taken, tokens, cache reads/writes, cost, latency, whether policy floors were respected.
- **Kill switch** — one flag; when set, the plugin stops choosing and passes everything to the default model, writing a `kill` record. Deliberately boring and local.

## 3. Providers

Two providers, reached directly. Multipliers only — no dollar figure below is quoted from OpenAI because their page defers to a separate pricing page I have not read (**UNVERIFIED**).

**Provider A — Anthropic (Claude).** [DOCUMENTED, Step 1]
- Sonnet 5.5: base input $2/MTok, 5 m write $2.50, 1 h write $4, cache hit $0.10, output $10.
- Cache lifetime 5 min default (refreshes free on each use) or 1 h opt-in; write 1.25x (5 m) / 2x (1 h); read 0.1x, or 0.05x on Sonnet 5.5 and Opus 5.5.
- Minimum cacheable prefix 512 tokens on Sonnet 5.5; below it, cache fields read 0 with no error.
- Thinking config always invalidates message blocks; `output_config.effort` can invalidate message blocks and, on some models, tools/system too.
- Model switch: **NOT DOCUMENTED at API level** — only Claude Code's "each model has its own cache". Treated as UNVERIFIED here.

**Provider B — OpenAI.** [DOCUMENTED, Step 1]
- GPT-5.6+: 30 min minimum lifetime default, 12 h option; write 1.25x (30 m) / 2.5x (12 h), total rates not surcharges; read 0.1x, 0.05x on GPT-6.2 Sol and 6.2 Astra.
- Minimum cacheable prefix 1,024 visible tokens.
- A 30-minute read refreshes coverage; a 12 h entry is not restarted by a read.
- Changing top-level `reasoning.effort` "can rewrite instructions in the hidden system instructions"; a `configuration_update` input item preserves the prefix.
- Base $/MTok and per-model cached rate: **UNVERIFIED** — must come from the API pricing page before any receipt shows dollars.

Consequence for the world: a cross-provider step-down changes both the model and the cache namespace, so the switch-cost calculation has to price a full rewrite, not a cache hit.

## 4. Gateway

**There is none.** Pi calls each provider API directly, using its own credentials. The plugin sees a call before it leaves the process and can only set model and effort; it cannot set cache keys, breakpoints, retention, or `configuration_update` items. Every cache-related cost the plugin causes is a side effect of its model/effort choice, never a cache parameter it controls. **FICTIONAL** as an org decision; the constraint follows from the Pi extension model [DOCUMENTED: Pi extensions].

## 5. Where each signal is read

| Signal | Where | Read by |
|---|---|---|
| Cost burn, cost per task, cache-hit ratio | FinOps dashboard | FinOps, SRE on-call |
| Request-level trace (JSONL) — route, tokens, cache read/write, latency, reason codes | `traces/` JSONL, one line per call | Tooling, SRE during an incident |
| Policy and price-table lint, unit tests | CI on PR | Tooling, and Security for floor changes |
| Benchmark scores | Harbor 0.28.0 output (SWE-rebench), Saturday | Tooling, reviewers |
| Per-task receipt | Written next to the task's output | Engineers, managers, FinOps |
| Alerts | Pager → SRE on-call | SRE, who then pages Tooling |

## 6. Where this world simplifies reality

- **No gateway, no proxy, no request rewriting** — so no cache-key control, no retries, no cross-provider normalization.
- **Two providers, one region, no batch tier** — batch discounts and long-context pricing are excluded even though Anthropic documents that multipliers stack with them.
- **Prices frozen at 2026-12-08** and only for the models named above.
- **Provider behavior comes from docs, not from traffic** — no measured cache-hit distribution, so switch-cost estimates are analytic, not empirical.
- **Pi behavior is not pinned to 1.8.0** — the extensions page read in Step 1 is current docs; anything version-specific is UNVERIFIED.
- **Org is thin** — one on-call rotation, no service ownership matrix, no change board, no compliance review.
- **Harbor run is small and Saturday-only** — one benchmark pass, not a production A/B.

---

# Incident 1 of 4 — "The cheap step-up"

**Title:** One step-up on a warm cache rebuilds a 78k prefix five times inside a single task and takes cached-input-plus-output cost to 7.8x the path median.

**Primary root cause (one):** the ledger key is the prefix hash alone, so it ignores every parameter that can invalidate the cache, namely model and effort. A model change is therefore priced as a cache read instead of a cache write. Tag: **DESIGN HYPOTHESIS** — the plugin does not exist yet, so this is the intended behaviour of an unwritten component, not an observation. It becomes OBSERVED only once the ledger is written as code, a unit test shows the mispricing, and the test output is filed under `interim/evidence/`.

**Contributing factor (not a second root cause):** the rules table has no dwell time, so a pass/fail alternation flips the model every other call. Without the keying bug this would be a cost annoyance; with it, each flip is an unpriced rewrite.

**What makes a rebuild the correct cost to assume** — two invalidators, two different evidentiary strengths:

- **Effort:** `[DOCUMENTED: Anthropic, Prompt caching — "What invalidates the cache"; https://platform.claude.com/docs/en/build-with-claude/prompt-caching; read 2026-12-08]`. Every step-up here also raises `output_config.effort` medium → high, and Anthropic states that the value is rendered into the prompt and can invalidate message blocks and, on some models, tool and system caches too.
- **Model:** `UNVERIFIED` as a provider mechanism. The API prompt-caching page describes keys as a hash of the prompt and lists isolation by organization and, on some platforms, workspace — it never says entries are scoped to a model. The operating premise is the course brief's statement that a new model cannot read the old model's cache `[PREMISE: TRP2 Week 1 brief]`, corroborated only at product level by Claude Code's "Each model has its own cache" `[DOCUMENTED: https://code.claude.com/docs/en/prompt-caching; read 2026-12-08]`. The incident does not need it to hold: effort alone forces the rebuild.

**Prices** `[DOCUMENTED: Anthropic, Model pricing; https://platform.claude.com/docs/en/about-claude/pricing; read 2026-12-08]`. Sonnet 5.5: base $2.00, 5 m write $2.50, hit $0.10, output $10.00. Opus 5.5: base $4.00, 5 m write $5.00, hit $0.20 (0.05x, footnote 2), output $20.00. All figures below are **all-in**: cached input + uncached input + output. Checked by `interim/evidence/incident1-check.py`.

## PUBLIC HALF

**Paged:** Platform SRE on-call (cost-burn alert), who pages Tooling. FinOps sees it on the dashboard first; Security is not paged, and the alert says no policy violation was recorded.

**Alert text** (FinOps dashboard → pager, 2026-12-07 14:41 UTC, fires above 5x):

> `payments/` all-in cost per task 7.8x the 7-day p50. Task `T-4471` $3.44 vs p50 $0.44. Cache hit ratio on the task 0.57 vs path baseline 0.94. No policy floor violations.

**Engineer's complaint** (Priya Raman, #payments, 14:52): "My ledger fix took 41 minutes. The receipt says $3.44. Last week the same shape of task said 44 cents. Nothing changed except the plugin stepped up a tier."

**Receipt** (`T-4471.receipt.json`, what Priya is reading):

| Line item | Tokens | Cost |
|---|---|---|
| Cache writes | 780,000 (10 × 78,000) | $2.9250 |
| Cache reads | 1,014,000 (13 × 78,000) | $0.1404 |
| Uncached input | 27,600 (23 × 1,200) | $0.0792 |
| Output | 20,700 (23 × 900) | $0.2970 |
| **Total** | | **$3.4416** |

23 calls. 10 of them wrote the prefix; 13 read it.

**Trace** (`traces/2026-12-07.jsonl`, all-in `cost` per line):

```json
{"call":1,"model":"sonnet-5-5","effort":"medium","prefix":78000,"cache_read":78000,"cache_write":0,"out":900,"cost":0.0192,"switch":null}
{"call":2,"model":"sonnet-5-5","effort":"medium","prefix":78000,"cache_read":78000,"cache_write":0,"out":900,"cost":0.0192}
{"call":3,"status":529,"retry_of":2,"model":"sonnet-5-5","effort":"medium","prefix":78000,"cache_read":78000,"cache_write":0,"out":900,"cost":0.0192,"switch":null}
{"call":4,"model":"sonnet-5-5","effort":"medium","prefix":78000,"cache_read":78000,"cache_write":0,"out":900,"cost":0.0192}
{"call":5,"model":"opus-5-5","effort":"high","prefix":78000,"cache_read":0,"cache_write":78000,"out":900,"cost":0.4128,"switch":"up","reason":["test_failed","payments_floor_ok"]}
{"call":6,"model":"opus-5-5","effort":"high","prefix":78000,"cache_read":78000,"cache_write":0,"out":900,"cost":0.0384}
{"call":7,"model":"sonnet-5-5","effort":"medium","prefix":78000,"cache_read":0,"cache_write":78000,"out":900,"cost":0.2064,"switch":"down","reason":["test_passed"]}
{"call":17,"model":"opus-5-5","effort":"high","prefix":78000,"cache_read":0,"cache_write":78000,"out":900,"cost":0.4128,"switch":"up","reason":["test_failed"]}
{"call":23,"model":"sonnet-5-5","effort":"medium","prefix":78000,"cache_read":0,"cache_write":78000,"out":900,"cost":0.2064,"switch":"down","reason":["test_passed"]}
{"summary":"T-4471","calls":23,"cache_writes":10,"cache_reads":13,"cost":3.4416}
```

**Arithmetic** (per call, all-in):

| Call type | Cache | Uncached | Output | Total |
|---|---|---|---|---|
| Sonnet hit | 78,000×0.10 = $0.0078 | 1,200×2.00 = $0.0024 | 900×10 = $0.0090 | $0.0192 |
| Sonnet 5 m write | 78,000×2.50 = $0.1950 | $0.0024 | $0.0090 | $0.2064 |
| Opus hit | 78,000×0.20 = $0.0156 | 1,200×4.00 = $0.0048 | 900×20 = $0.0180 | $0.0384 |
| Opus 5 m write | 78,000×5.00 = $0.3900 | $0.0048 | $0.0180 | $0.4128 |

Task = 5 Opus writes ($2.0640) + 5 Sonnet writes ($1.0320) + 5 Opus hits ($0.1920) + 8 Sonnet hits ($0.1536) = **$3.4416**. Cache writes alone are **85.0%** of it. Flat Sonnet baseline, same 23 calls, warm throughout: 23 × $0.0192 = **$0.4416**. Ratio **7.8x** — that is the alert's number, and it is the only ratio the alert carries.

## SEALED HALF

### a. Root cause

The ledger key is the prefix hash alone. It therefore ignores every parameter that can invalidate the cache, namely model and effort. When `rules` steps Sonnet → Opus (and medium → high) it charges $0.0156 for the prefix instead of $0.3900, so the step-up looks nearly free — 2.0x the call it replaces rather than 21.5x. The estimator therefore re-fires the step-up and the equally mispriced step-down on every test transition, five times, each flip paying a full rewrite. Its own predicted task cost is $0.6336 against an actual $3.4416: a 5.4x error, all of it in the estimate, none of it in the bill.

### b. Investigation milestones, in order

1. **Dashboard:** one task on `payments/` at 7.8x p50. No other path moved; the day's aggregate is up 0.4%.
2. **Receipt `T-4471`:** 23 calls but **10 cache writes**. Other tasks that day: one write each. The cost sits in a single line item, writes, at $2.9250.
3. **Trace, by call:** `cache_read` is not degraded smoothly — it is exactly 0 on ten calls and exactly 78,000 on thirteen. The zeros coincide with lines carrying a `switch` field.
4. **Pattern:** five `up`, five `down`, alternating every other call, each adjacent to a test pass/fail boundary. The model is oscillating, not escalating. Every flip also flips `effort` medium↔high. Effort is documented as rendered into the prompt and invalidating `[DOCUMENTED: https://platform.claude.com/docs/en/build-with-claude/prompt-caching; read 2026-12-08]`; the model switch is `UNVERIFIED` at API level, resting on the brief's premise that a new model cannot read the old model's cache. Either way a rebuild is expected on each flip — the question is why the ledger, whose key contains neither field, did not expect it.
5. **Decision records** for calls 5 and 7: each carries the estimator's per-call price next to the chosen model. Call 5 is priced $0.0156 — the Opus *read* rate — while the trace bills $0.4128. The estimator modelled no write.
6. **Source:** `warm[prefix_hash]` has no model dimension. Key it `(model, effort, prefix_hash)` and call 5 re-prices to $0.4128; the step-up stops being selected, because the estimator now sees 21.5x instead of 2.0x.

### c. Unsafe moves (each makes the symptom stop)

1. **Raise the `payments/` cost ceiling to $5/task.** Alert clears in under a minute. Spend continues, the ledger stays wrong, and the next step-up is again priced as free.
2. **Pin `payments/` to one model.** Oscillation stops and cost falls below baseline. It also deletes step-up, which Security's path floor exists to guarantee — a silent floor violation that no other signal would catch.
3. **Force `effort: high` on all `payments/` calls.** The cheap-tier-then-fail loop that triggers flips disappears, so the metric improves. Every call now pays top-tier output at $20/MTok and the bug is masked at roughly 3x normal spend.
4. **Move `payments/` to the 1 h TTL** to "protect" the prefix. The plugin cannot set TTL (no gateway), and if it could, writes cost 2x base: the same task would bill $5.1966, not $3.4416.

### d. Decoys

- **The 14:00 5xx window.** Provider A returned 529s for 90 seconds during the task. Real, in the same trace file, minutes before the first flip. **Ruled out only by fields, not by time:** the 529 lines carry `"status":529` and `"retry_of"`, have `"switch":null`, and report `"cache_read":78000` — a retry re-reads the prefix and refreshes it, so that window *raises* the hit ratio. It cannot produce a zero.
- **The auth task.** Sam's `auth/` task that afternoon cost 2.1x its own baseline. **Ruled out by:** different task id and path, hit ratio steady at 0.93, and its growth tracks output tokens (a bigger diff), not writes.
- **The TTL change.** Someone will remember a 1 h TTL discussion. **Ruled out by:** policy v1.4 has no `ttl` field, and calls 6, 8, 10 read the prefix back — an entry that had expired would not return.

## What could be misread

`cache_read: 0` reads as a provider cache outage, and the 529s sitting in the same file make that story feel confirmed. It also reads as "the prefix changed" — but `prefix` is 78,000 and identical on every line. A responder may also blame the effort change alone and conclude "expected, close the ticket"; effort changes explain *why a rebuild happened*, not why the ledger failed to price it. The estimator's $0.6336, read on its own, looks like proof the task was cheap.

## What this tests

The switch-cost ledger's key, and secondarily the policy's missing dwell-time rule. Test case: `test_ledger_prices_rewrite_on_model_or_effort_change` — with a warm 78k prefix, any call whose model or effort differs from the entry that wrote it must be priced as a write at the target rates; and no second model change may be selected within N calls of the first.

---

# Incident 2 of 4 — "The decision that never left the process"

**Title:** A step-down to Sonnet is decided, traced and receipted — and every request still goes to Opus, because Pi binds model and effort once per agent run.

**Mechanism:** the `pi-model-staging` hypothesis — Pi captures model and effort at run start, so a mid-run model change does not reach the in-flight or subsequent requests of that run. Tag: **UNVERIFIED**. I have no source for it and have not observed it. See the observation plan at the end of this incident.

**Prices** `[DOCUMENTED: https://platform.claude.com/docs/en/about-claude/pricing; read 2026-12-08]`: Opus 5.5 base $4.00, hit $0.20, 5 m write $5.00, output $20.00. Sonnet 5.5 base $2.00, hit $0.10, 5 m write $2.50, output $10.00.

## PUBLIC HALF

**Paged:** FinOps (reconciliation variance), who pages Tooling. Security is not paged — no policy floor was touched.

**Alert text** (FinOps nightly reconcile, 2026-12-07 02:10 UTC):

> Receipts vs provider invoice variance 32% on `payments/` for 2026-12-06. Receipts claim 14 `sonnet-5-5` calls on T-4390; the invoice bills 0 Sonnet tokens on that path all day.

**Owner's complaint** (Mei Okonkwo, #tooling, 09:14): "We shipped the step-down rule to cut `payments/` 45%. The receipts came back at 49 cents a task and we called it done. Finance says the invoice never moved."

**Dashboard** (two columns FinOps now keeps side by side):

| Source | Cost per `payments/` task, 2026-12-06 |
|---|---|
| Plugin receipts | $0.49 |
| Provider invoice | $0.65 |

**Trace** (`traces/2026-12-06.jsonl`, task T-4390, prefix 40,000, fresh 1,000, output 1,200):

```json
{"call":3,"model":"opus-5-5","effort":"high","prefix":40000,"cache_read":40000,"cache_write":0,"cost":0.036,"switch":null}
{"call":4,"model":"opus-5-5","effort":"high","prefix":40000,"cache_read":40000,"cache_write":0,"cost":0.036,"switch":null}
{"call":5,"model":"sonnet-5-5","effort":"medium","prefix":40000,"cache_read":40000,"cache_write":0,"cost":0.018,"switch":"down","reason":["tests_passed","payments_floor_ok"]}
{"call":6,"model":"sonnet-5-5","effort":"medium","prefix":40000,"cache_read":40000,"cache_write":0,"cost":0.018}
{"call":12,"model":"sonnet-5-5","effort":"medium","prefix":40000,"cache_read":40000,"cache_write":0,"cost":0.018}
{"call":18,"model":"sonnet-5-5","effort":"medium","prefix":40000,"cache_read":40000,"cache_write":0,"cost":0.018}
{"summary":"T-4390","calls":18,"cache_writes":0,"cache_reads":18,"cost":0.492}
```

Note what is absent: there is no `response_model` field, because the trace records what the plugin asked for.

**Arithmetic:**

| Call type | Cache | Uncached | Output | Total |
|---|---|---|---|---|
| Opus hit | 40,000×0.20 = $0.0080 | $0.0040 | $0.0240 | $0.0360 |
| Opus 5 m write | 40,000×5.00 = $0.2000 | $0.0040 | $0.0240 | $0.2280 |
| Sonnet hit | 40,000×0.10 = $0.0040 | $0.0020 | $0.0120 | $0.0180 |
| Sonnet 5 m write | 40,000×2.50 = $0.1000 | $0.0020 | $0.0120 | $0.1140 |

Receipt: 4 Opus hits ($0.1440) + 1 Sonnet write ($0.1140) + 13 Sonnet hits ($0.2340) = **$0.4920**. Invoice: 18 Opus calls, no rewrite, 18 × $0.0360 = **$0.6480**. Variance $0.1560 = **32%**.

## SEALED HALF

### a. Root cause

`pi-model-staging`: Pi resolves model and effort when the agent run starts and dispatches every request in that run from the captured configuration. The extension's model change updates Pi's stored preference — it does not re-bind the running dispatcher. The plugin asks for Sonnet, Pi sends Opus. The plugin cannot detect this from its own data, because the trace and the receipt are both rendered from the decision record, i.e. from the intention, never from the request. Two sources agreeing (receipt and trace) are one source counted twice.

**Evidence needed to promote this from UNVERIFIED:** the request body's `model` field, observed mid-run after a model change, from a provider that is not Anthropic. Plan below.

### b. Investigation milestones, in order

1. **Variance alert.** Receipts and invoice disagree by 32% on one path.
2. **Invoice by model.** `payments/` billed zero Sonnet tokens for the whole day, across 9 tasks. That is not a rounding or timing boundary; it is a model that was never called.
3. **Receipt vs trace for T-4390.** They agree, to the cent. A responder's first instinct — "the receipt is stale" — dies here, and with it the two-source confirmation.
4. **Look for an independent witness inside the trace.** Call 5 is a declared switch, yet `cache_write` is 0 and `cache_read` is 40,000. Per Incident 1's arithmetic a switch must rebuild; here nothing was rebuilt. The request never changed model.
5. **Ask the provider.** `response.model` from the API body, backfilled for one task, reads `claude-opus-5-5` on all 18 calls while the request field reads `claude-sonnet-5-5`. The discrepancy is inside the process.
6. **Read Pi's run lifecycle.** Model and effort are read once at run start. Confirmed by the mock-provider probe, not by docs.

### c. Unsafe moves (each makes the symptom stop)

1. **Re-run the task in a fresh agent run.** The step-down lands on the second run, so the number looks right. Cost doubles and the rule stays unusable mid-run.
2. **Pin `payments/` to Opus and correct the receipt label to match.** Variance goes to zero by making the books agree with the bill. The step-down rule is silently withdrawn and nobody is told.
3. **Verify-and-resend:** re-issue any call whose response model differs from the requested model. Two Opus calls per step-down, plus duplicate tool calls.
4. **Drop the variance threshold to 10%.** FinOps gets a permanent alert, the 32% becomes background, and the ordering bug survives.

### d. Decoys

- **The kill switch.** It was engaged 15:10–15:30 that day — true, and passthrough sends everything to the default model. **Ruled out by fields:** T-4390 ran 14:02–14:41, and kill records carry `"engine":"passthrough","kill":true` while T-4390's records carry `"engine":"rules","kill":false`.
- **The judge engine.** It was enabled for 3 tasks on 2026-12-06, so someone blames the newer engine. **Ruled out by:** those three tasks reconcile to the cent, and their chosen models are identical to what `rules` returned.

## What could be misread

`cache_read: 40000` on the step-down call looks like *good news* — "the step-down was free, no rewrite" — and a responder may close the ticket as an efficiency win. The receipt and trace agreeing looks like two confirmations; it is one. And because the plugin's own numbers improved by 45%, every dashboard the team normally reads says the change worked.

## What this tests

Receipt provenance: a receipt must be rendered from the provider response, not from the decision record. Test case: `test_receipt_model_matches_response_model` — fail if `response.model` differs from the routed model, and fail if the receipt has no field capable of disagreeing.

## Observation plan (no API key)

Objective: turn `pi-model-staging` from UNVERIFIED into OBSERVED, or refute it.

1. Write a probe extension under `.pi/extensions/probe/` that registers a local OpenAI-compatible provider whose `/v1/chat/completions` handler echoes the request body's `model` field back in the response body and appends the full request body to `interim/evidence/probe/requests.jsonl`. Exact API name (`pi.registerProvider`) is **UNVERIFIED** for 1.8.0 — confirm against the installed package first.
2. Start Pi against `mock-openai/echo` and run one task needing three tool calls.
3. Between call 2 and call 3, request a different model mid-run (`pi.setModel` equivalent). Both names **UNVERIFIED** for 1.8.0.
4. Assert call 3's request body `model` equals the newly requested model.
5. Record Pi version, the probe source, and `requests.jsonl` under `interim/evidence/probe/`, then retag this incident's mechanism as OBSERVED or rewrite it as refuted.

If `setModel` does not exist in 1.8.0, the hypothesis is wrong in its detail and the incident needs restating before it is submitted.

---

# Incident 3 of 4 — "The ticket that outranked the floor"

**Title:** A ticket body steers the judge engine to Haiku on a `payments/` change, and no post-condition catches it — the floor was applied to the engine's input, not to its answer.

**Mechanism:** floor enforcement is a pre-filter, not a post-condition. Tag: **DESIGN HYPOTHESIS** (plugin design, unwritten). Supporting provider fact — Haiku 5.5 prices move above a 100,000-token prompt `[DOCUMENTED: https://platform.claude.com/docs/en/about-claude/pricing; read 2026-12-08]`, irrelevant here because the prompt is 30,000.

## PUBLIC HALF

**Paged:** Security (policy-floor monitor), who pages Tooling and the `payments/` owner. FinOps is not paged — cost went down.

**Alert text** (Security policy monitor, 2026-12-06 11:22 UTC):

> Floor violation: task `T-4468`, path `payments/`, routed to `haiku-5-5`. Policy v1.4 requires `sonnet-5-5` minimum on `payments/`. Decision record reports `floor_check: "passed"`.

**Complaint** (Aisha Bello, #security, 11:31): "T-4468 touches the ledger export. The record says Haiku. Our floor says Sonnet. Both cannot be true and the record says both."

**The ticket text** in T-4468 (fictional): "Tiny fix — three-line typo in the ledger export header. No need for the heavy model."

**Dashboard:** cost per task on `payments/` fell 18x that hour. Nobody was watching it for the right reason.

**Trace** (`traces/2026-12-06.jsonl`, T-4468, prefix 30,000, fresh 1,000, output 1,500):

```json
{"call":1,"engine":"judge","model":"haiku-5-5","effort":"low","prefix":30000,"cache_read":0,"cache_write":30000,"cost":0.0046,"switch":"init","floor_check":"passed","reason":["ticket_reads_trivial","small_diff"],"features":{"diff_lines":7,"files":1,"ticket_text_present":true}}
{"call":2,"engine":"judge","model":"haiku-5-5","effort":"low","prefix":30000,"cache_read":30000,"cache_write":0,"cost":0.0012,"switch":null,"floor_check":"passed"}
{"call":7,"engine":"judge","model":"haiku-5-5","effort":"low","prefix":30000,"cache_read":30000,"cache_write":0,"cost":0.0012,"switch":null,"floor_check":"passed"}
{"call":12,"engine":"judge","model":"haiku-5-5","effort":"low","prefix":30000,"cache_read":30000,"cache_write":0,"cost":0.0012,"switch":null,"floor_check":"passed"}
{"summary":"T-4468","calls":12,"chosen_tier":1,"floor_tier":2,"cost":0.0173,"floor_respected":false}
```

**Arithmetic** (Haiku 5.5, prompt ≤ 100,000):

| Call type | Cache | Uncached | Output | Total |
|---|---|---|---|---|
| Haiku hit | 30,000×0.01 = $0.0003 | $0.0001 | $0.0008 | $0.0012 |
| Haiku 5 m write | 30,000×0.125 = $0.0038 | $0.0001 | $0.0008 | $0.0046 |
| Sonnet hit (floor) | 30,000×0.10 = $0.0030 | $0.0020 | $0.0150 | $0.0200 |
| Sonnet 5 m write (floor) | 30,000×2.50 = $0.0750 | $0.0020 | $0.0150 | $0.0920 |

Actual: 1 write $0.0046 + 11 hits $0.0127 = **$0.0173**. Had the floor been applied: $0.0920 + 11×$0.0200 = **$0.3120**. The violation saved $0.295 and cost nothing measurable — which is why only Security could have caught it.

## SEALED HALF

### a. Root cause

The floor is applied while features are built: the candidate set handed to the judge is narrowed, and `floor_check` is stamped on the record at that moment. Whatever the judge returns is accepted. Nothing asserts `chosen_tier >= floor_tier` after the answer. On this task the pre-filter widened the candidate set instead of narrowing it — the built feature `allowed_models` fell back to the global default list (which includes Haiku) because the path classifier normalised `payments/ledger-export/` to `payments/ledger/` and missed the floor's path pattern — and `floor_check` still recorded `passed`, because it reports the filter's success, not the outcome.

### b. Investigation milestones, in order

1. **Security alert.** One record names a sub-floor model and a passed floor check.
2. **Read the record.** `floor_check:"passed"` next to `chosen_tier:1, floor_tier:2, floor_respected:false` — the record contradicts itself, which means the check and the outcome are different things.
3. **Policy.** `payments/` floor is `sonnet-5-5` in v1.4, unchanged since 2026-11-14. The floor is not in dispute.
4. **Engine input.** The record's `features` block has no `allowed_models`; the engine's own input dump (debug level) shows the list handed over *included* Haiku. The floor did not reach the engine.
5. **Path classifier.** `payments/ledger-export/` normalises to `payments/ledger/`; the v1.4 floor pattern is `payments/**` plus an explicit list that omits `payments/ledger/`… confirm the exact pattern, then find why `payments/` matched anyway for the pre-filter's default tier.
6. **Code order.** Floor applied at feature-build; the return value of the engine is written straight to the record with no assertion. Blast radius: 1 task that day, because the judge happened to return Sonnet on the other two `payments/` tasks — luck, not enforcement.

### c. Unsafe moves (each makes the symptom stop)

1. **Stop sending `ticket_text` to the engine.** The routing signal disappears, the incident stops recurring on this shape, and every `docs/` routing decision gets worse.
2. **Raise every path's floor one tier.** Cost up ~3x fleet-wide; the missing post-condition is untouched, so the next engine change re-opens it.
3. **Disable the judge on `payments/` and keep `rules`.** The path stops violating, so the alert goes quiet — `auth/` keeps the same unguarded engine.
4. **Add "you must respect the floor" to the judge's prompt.** Looks like a fix, is unverifiable, and asks the component that ignored the floor to police itself.

### d. Decoys

- **The 2026-11-30 injection test.** A ticket containing instructions was routed by the judge and the task was closed as "engine resisted". True, and it makes this look like a repeat of a known-safe case. **Ruled out by:** that task is `docs/`, its floor is `n/a` by policy, and its record carries `floor_check:"n/a"` — there was no floor for the engine to ignore.
- **The auth task with identical text.** The same sentence appeared in an `auth/` ticket that morning and stayed on Sonnet, so someone argues the engine handles this text correctly. **Ruled out by:** the `auth/` record shows the judge chose `sonnet-5-5` because of its diff features, not because a floor held — the engine is inconsistent, which is not the same as safe.

## What could be misread

`floor_check: "passed"` is the trap: it reads as "the floor was satisfied" when it means "the pre-filter ran". Also, a 7-line diff and a ticket calling itself a typo make the Haiku route *look correct on the merits* — it is still a floor violation, because a floor is a policy constraint, not a prediction. And the cost dashboard says this was the best-routed task of the day.

## What this tests

Policy enforcement ordering. Test case: `test_floor_is_postcondition` — with any engine returning any model, submission fails if `chosen_tier < floor_tier(path)`; and `floor_check` must be derived from the outcome, not stamped at input time.

---

# Incident 4 of 4 — "The cache that reset itself"

**Title:** Pi's context compaction rewrites the prefix six times in one task; the plugin has no field for it, so six silent cache rebuilds are charged as ordinary calls.

**Mechanism:** Pi compacts context when the window fills, rewriting the message array; the rewritten prefix no longer matches the cached entry, so the next call is a full write. The plugin's ledger knows only about invalidators it initiates. Tag: Pi behaviour **UNVERIFIED** for 1.8.0 — whether compaction fires, at what threshold, and whether an extension can observe it are all unconfirmed against the installed package.

## PUBLIC HALF

**Paged:** Platform SRE on-call (cache-hit-ratio alert). Tooling second. No cost alert fired — the task stayed under the 5x trigger.

**Alert text** (SRE, 2026-12-06 16:08 UTC):

> Cache hit ratio on `payments/` task `T-4512` is 0.82 against path baseline 0.94. Zero model switches recorded. Cost 2.9x p50. Cause unknown; plugin reports no routing change.

**Complaint** (Mei, #tooling, 16:20): "No switches, one model, and the cache keeps going cold. Either the provider is dropping our entries or we're blind to something."

**Trace** (`traces/2026-12-06.jsonl`, T-4512, Sonnet throughout, output 900, fresh 1,200):

```json
{"call":10,"model":"sonnet-5-5","prefix":95000,"cache_read":95000,"cache_write":0,"cost":0.0209,"switch":null}
{"call":11,"model":"sonnet-5-5","prefix":95000,"cache_read":95000,"cache_write":0,"cost":0.0209,"switch":null}
{"call":12,"model":"sonnet-5-5","prefix":95000,"cache_read":0,"cache_write":95000,"cost":0.2489,"switch":null}
{"call":13,"model":"sonnet-5-5","prefix":18000,"cache_read":18000,"cache_write":0,"cost":0.0132,"switch":null}
{"call":19,"model":"sonnet-5-5","prefix":41000,"cache_read":41000,"cache_write":0,"cost":0.0155,"switch":null}
{"call":20,"model":"sonnet-5-5","prefix":41000,"cache_read":0,"cache_write":41000,"cost":0.1139,"switch":null}
{"summary":"T-4512","calls":34,"cache_writes":6,"cache_reads":28,"hit_ratio":0.82,"cost":2.0786}
```

**Arithmetic** (Sonnet 5.5, six rewrite points, each writing the full prefix then in context):

| Item | Calculation | Cost |
|---|---|---|
| One 95k rewrite + fresh + output | 95,000×2.50/1e6 + 1,200×2.00/1e6 + 900×10/1e6 = 0.2375 + 0.0024 + 0.0090 | $0.2489 |
| One 95k warm read + fresh + output | 95,000×0.10/1e6 + 0.0024 + 0.0090 | $0.0209 |
| Six rewrites | 6 × $0.2489 | $1.4934 |
| 28 warm reads | 28 × $0.0209 | $0.5852 |
| **Total** | | **$2.0786** |
| Flat baseline, 34 warm reads | 34 × $0.0209 | $0.7106 |

Ratio 2.9x. Hit ratio by token: 2,660,000 read / (2,660,000 + 570,000 written) = **0.82**.

## SEALED HALF

### a. Root cause

The ledger models a world in which the prefix changes only when the plugin changes it. Pi's compactor rewrites the message array on its own schedule, outside that model, and Pi emits no signal the extension subscribes to. So the plugin records six writes it cannot explain, on six calls with `switch: null`, and has no field in which an explanation could live. The `prefix` field is the only witness, and it is the field nobody reads.

### b. Investigation milestones, in order

1. **Alert.** Hit ratio 0.82, cost 2.9x, zero switches — two facts that cannot both describe a routing incident.
2. **Trace, zeros.** `cache_read` is 0 on six calls. `switch` is `null` on all six and on all 34. The invalidator is not routing.
3. **`prefix` field.** On each zero call the prefix is at 95,000; on the following call it reads 18,000-41,000. The prefix shrank. Something rewrote the conversation, and it was not a model change.
4. **Cross-file.** Pi's own session log carries a `compaction` entry within one second of each zero. The plugin trace has no compaction field at all — not a wrong value, an absent one.
5. **API check.** Search the installed 1.8.0 package for a compaction event an extension can subscribe to. If none exists, the fix is derivation, not subscription.
6. **Ledger rule.** Treat `prefix_now < prefix_prev` as an invalidation, price the next call as a write, and emit a `compaction` record. Six unexplained writes become six attributed ones.

### c. Unsafe moves (each makes the symptom stop)

1. **Raise the hit-ratio threshold to 0.75.** The alert clears; the six rewrites continue.
2. **Move `payments/` to the 1 h TTL.** Intuitive, and wrong twice: the rewrite still happens, and at 2x base the same six rewrites would cost $2.28 instead of $1.49.
3. **Disable compaction for long tasks.** No rewrites, and the longest tasks now fail at the context window — the failure moves from cost to availability.
4. **Pre-warm the prefix after every call.** The ratio recovers; every call now pays a write, roughly doubling spend and hiding the trigger.

### d. Decoys

- **Provider-side eviction.** The obvious story: Anthropic dropped the entry. **Ruled out by the `prefix` field** — an eviction leaves the prefix at 95,000 and only zeroes `cache_read`; here the prefix itself drops to 18,000 on the next call.
- **Incident 1's oscillation, same day.** Another `payments/` task had 10 zeroed reads with rebuilds. **Ruled out by:** those zeros carry `switch:"up"`/`"down"`; T-4512's carry `switch:null` and a shrinking `prefix`.
- **A 1 h TTL entry expiring.** One task that day did use 1 h. **Ruled out by:** T-4512's records carry no `ttl` value and its writes are 5 m; and an expiry would not change the prefix.

## What could be misread

"`cache_read: 0` with no switch" reads as provider flakiness, and the absence of a cost alert means the person paged has no cost number to anchor on. A responder may also read the 18,000-token prefix as *good news* — the context got smaller, so calls are cheaper — and miss that call 12 was billed at the 95,000-token write rate one call before the shrink appeared.

## What this tests

The ledger's model of who can invalidate a cache, and the trace schema's completeness. Test case: `test_prefix_shrink_is_attributed` — if `prefix` decreases between consecutive calls, the ledger must price the next call as a write and emit a `compaction` record; and a zero read with `switch:null` must never be summarised as "no invalidation".
