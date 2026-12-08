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
