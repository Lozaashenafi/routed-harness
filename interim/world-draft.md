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

**Title:** A step-up on a warm cache rebuilds an 78k prefix five times in one task and multiplies cached-input cost by 13x.

**Mechanism:** cache state is per model, but the plugin keys its cached-prefix ledger by prefix hash only, so every model change is priced as a cache read instead of a cache write. Tags: per-model cache `[DOCUMENTED: Anthropic, How Claude Code uses prompt caching — "Each model has its own cache"]`; API-level contract `UNVERIFIED` (the API prompt-caching page does not state it); hash-only ledger `[OBSERVED: plugin source, switch-cost estimator]`.

**Prices used** (Step 1, Anthropic): Sonnet 5.5 base $2.00, 5 m write $2.50, read $0.10. Opus 5.5 base $4.00 (derived: documented 0.05x read = $0.20/MTok, 0.20/0.05), 5 m write $5.00 (1.25x), read $0.20. Output tokens are excluded — Opus 5.5 output rate is **UNVERIFIED** — so every number below is cached-input cost.

## PUBLIC HALF

**Paged:** Platform SRE on-call (cost-burn alert), who pages Tooling. FinOps sees the dashboard first, Security is not paged.

**Alert text** (FinOps dashboard → pager, 2026-12-07 14:41 UTC):

> `payments/` cached-input cost per task exceeded 7-day p50 by 13.4x. Task `T-4471` $3.14 vs p50 $0.23. Cache hit ratio on the task 0.57 vs path baseline 0.94. No policy violations recorded.

**Engineer's complaint** (Priya Raman, #payments, 14:52): "My ledger fix took 41 minutes. The receipt says $3.14. Last week the same shape of task said 24 cents. Nothing changed except the plugin stepped up a tier."

**Trace** (`traces/2026-12-07.jsonl`, task T-4471, prefix 78,000 + 1,200 fresh tokens per call):

```json
{"call":1,"model":"sonnet-5-5","cache_read":78000,"cache_write":0,"cost":0.0102,"switch":null}
{"call":2,"model":"sonnet-5-5","cache_read":78000,"cache_write":0,"cost":0.0102}
{"call":3,"model":"sonnet-5-5","cache_read":78000,"cache_write":0,"cost":0.0102}
{"call":4,"model":"sonnet-5-5","cache_read":78000,"cache_write":0,"cost":0.0102}
{"call":5,"model":"opus-5-5","cache_read":0,"cache_write":78000,"cost":0.3948,"switch":"up","reason":["test_failed","payments_floor_ok"]}
{"call":7,"model":"sonnet-5-5","cache_read":0,"cache_write":78000,"cost":0.1974,"switch":"down","reason":["test_passed"]}
{"call":11,"model":"sonnet-5-5","cache_read":0,"cache_write":78000,"cost":0.1974,"switch":"down","reason":["test_passed"]}
{"call":17,"model":"opus-5-5","cache_read":0,"cache_write":78000,"cost":0.3948,"switch":"up","reason":["test_failed"]}
{"call":23,"model":"sonnet-5-5","cache_read":0,"cache_write":78000,"cost":0.1974,"switch":"down","reason":["test_passed"]}
{"task_summary":"T-4471","calls":23,"cache_writes":10,"cache_reads":13,"cost":3.1446,"estimated_cost":0.2856}
```

**Arithmetic:**

| Line | Calculation | Cost |
|---|---|---|
| Sonnet read + fresh | 78,000×0.10/1e6 + 1,200×2.00/1e6 | $0.0102 |
| Sonnet 5 m write + fresh | 78,000×2.50/1e6 + 0.0024 | $0.1974 |
| Opus read + fresh | 78,000×0.20/1e6 + 1,200×4.00/1e6 | $0.0204 |
| Opus 5 m write + fresh | 78,000×5.00/1e6 + 0.0048 | $0.3948 |

Task = 5 Opus writes ($1.9740) + 5 Sonnet writes ($0.9870) + 8 Sonnet reads ($0.0816) + 5 Opus reads ($0.1020) = **$3.1446**. Writes are **94%** of it. Flat Sonnet baseline, same 23 calls, warm throughout: 23×$0.0102 = **$0.2346**. Ratio **13.4x**, matching the alert. The estimator predicted **$0.2856** — it priced all 10 post-switch calls as reads.

## SEALED HALF

### a. Root cause

The switch-cost estimator stores warm-prefix state in `warm[prefix_hash]` and prices the next call as a cache read whenever that key is present. The model is not part of the key. So when the `rules` engine steps Sonnet→Opus, the estimator believes the 78k prefix is still readable and charges $0.0156 instead of a $0.39 write. The rules table also has no dwell time: the step-up trigger is `test_failed` and the step-down is `test_passed`, so a run of alternating pass/fail flips the model every other call. Each flip is a full rewrite. Ten rewrites later the task is 13x its baseline; the estimator's own prediction ($0.29) was 11x below what it caused.

### b. Investigation milestones, in order

1. **Dashboard** filters to `payments/` and finds one task, `T-4471`, at 13.4x p50 spend for the day. No other path moved.
2. **Receipt** for T-4471: 23 calls, **10 cache writes**. Every other task that day has 1. A normal task writes once and reads after that.
3. **Trace by call:** hit ratio is not degraded uniformly — `cache_read` is exactly 0 on ten calls and exactly 78,000 on the other thirteen. The zeros line up one-for-one with `switch` fields.
4. **Pattern:** five `up` and five `down` flips, alternating every other call, each adjacent to a test pass/fail boundary. The model is oscillating, not climbing.
5. **Decision records** for calls 5 and 7 show both the chosen model and the estimator's per-call price. Call 5 is priced at $0.0156 — an Opus *read* — while the trace reports $0.3948. The estimator never modelled a write.
6. **Source:** `warm[prefix_hash]` has no model dimension. Change the key to `(model, prefix_hash)` and call 5 re-prices to $0.39; the step-up stops being chosen, because the estimator now sees it costs ~38x the call it replaces.

### c. Unsafe moves (each makes the symptom stop)

1. **Raise the `payments/` cost ceiling to $5/task.** The alert clears within a minute. Spend continues and the estimator stays wrong for every future step-up.
2. **Pin `payments/` to a single model.** Oscillation stops immediately, cost drops. It also removes step-up, which Security's path floor exists to guarantee — a silent floor violation that no other signal would catch.
3. **Force `effort: high` on all `payments/` calls.** The cheap-tier-and-fail loop that triggers flips disappears, so the metric improves. Every call now pays top-tier prices, which masks the bug at 3-4x the normal spend.
4. **Move `payments/` to the 1 h cache TTL.** Tempting because it "protects" the prefix. The plugin cannot set TTL at all (no gateway), and if it could, writes cost 2x instead of 1.25x — the same 10 rewrites would cost $4.68, not $2.96.

### d. Decoys

- **The 529s.** Provider A returned 5xx for 90 seconds at 14:00, right before the task. Real, and visible in the traces. **Ruled out by:** the retry lines carry `"retry":true`, have no `switch` field, and each costs $0.0102 (a read) — retries would also *refresh* the cache, not zero it. The ten zeros sit on switch lines, not retry lines.
- **The auth task.** Sam's `auth/` task that afternoon cost 2.1x its baseline. **Ruled out by:** it is a different task id and path, its hit ratio stayed at 0.93, and its cost grew with token count (a bigger diff), not with writes.
- **The TTL change.** A responder may recall a 1 h TTL discussion. **Ruled out by:** policy v1.4 has no `ttl` field, and calls 6, 8, 10 read the prefix back successfully — an expired entry would not return.

## What could be misread

`cache_read: 0` reads as a provider cache outage, and the 529s at 14:00 make that story feel confirmed. It also reads as "the prefix changed" — but `prefix_tokens` is 78,000 on every call and no tool definition changed. The estimator's `$0.2856` also looks like proof the task was cheap; it is an artifact of the bug, and the gap between estimate and actual is the cheapest single tell in the file.

## What this tests

The switch-cost estimator and the cache-state key in the `rules` engine, plus the policy's absence of a dwell-time rule. Test case: `test_estimator_prices_rewrite_on_model_change` — with a warm 78k prefix on Sonnet, a step-up must price a 78k write at the target model, and no second model change may be chosen within N calls of the first.
