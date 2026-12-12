# DESIGN

Working notes for the Pi routing plugin. Claims are tagged **OBSERVED** (ran it,
artifact named), **DOCUMENTED** (file/line or URL, recorded in
`docs/PI_API_1.8.0.md`), or **UNVERIFIED** (nobody checked it).

## 1. Platform test: does a mid-run model change take effect? (item 4b)

**Question.** If the router changes the model partway through a run, does the
next LLM call actually use the new model — and does that still hold when the new
model belongs to a different provider?

**Method.** A local OpenAI-compatible mock (`harness/mock/server.mjs`) logs the
`model` field of every request it receives. An extension
(`harness/mock/mock-extension.ts`) registers two separate providers, `mocka` and
`mockb`, and a virtual model whose `route()` returns `mocka/mock-small` for the
first request (`reason: "user"`) and a chosen model for the continuation. The
mock answers the first request with a `bash` tool call, so one turn produces two
model requests. Run inside `pi-dev` at Pi 1.8.0; full transcript in
**`harness/mock/OBSERVED-2026-12-11.txt`**.

**Result — same provider.** `mocka/mock-small` → `mocka/mock-large`; the second
HTTP request carried `"model":"mock-large"`.
**Result — cross provider.** `mocka/mock-small` → `mockb/mock-large`; the second
request went to `/b/v1/chat/completions` carrying `"model":"mock-large"`.
Both runs exited 0 with no retry and no extra request.

**`[OBSERVED: harness/mock/OBSERVED-2026-12-11.txt]`**

**What follows for the design.**

1. Per-request routing is real. The plugin can use one virtual model and change
   the physical model, including across providers, between calls. The
   cross-provider fallback plan (route within Claude only) is not needed on this
   evidence.
2. Pi persists the **dispatched** physical model on each assistant message, not
   the router's intention. The receipt must be built from that record, which is
   what makes Incident 2's failure mode (receipt renders the intention) avoidable
   by construction.
3. A cross-provider switch can never reuse the other provider's cache, so
   `estimate_switch` must price a full prefix write on the new provider. This is
   now a code requirement, not an assumption.

**Limits.** The mock speaks one protocol for both providers, so this proves Pi's
dispatch and routing, not either provider's real wire format or cache behaviour.
It covers `reason: user` and `reason: continuation` only; `retry` and `direct`
(compaction summaries) were not exercised, and cost fields were zero.

## 1b. Real providers: the constraint the mock could not show (4a-real)

Same virtual model, real APIs, real keys. Full evidence in
**`harness/real-provider/OBSERVED-2026-12-11.md`**.

| Direction | Switch point | Result |
|---|---|---|
| Claude → Gemini | mid-turn after Claude's tool calls | **HTTP 400** `INVALID_ARGUMENT`, twice |
| Gemini → Gemini (control) | mid-turn | works |
| Gemini → Claude | mid-turn | works |
| Claude → Gemini | turn boundary, `reason=user` | works |

The 400 is Gemini's `thought_signature` requirement: Gemini 3 wants a
signature on every `functionCall` part it is asked to continue from, only
Gemini produces one, and Pi preserves signatures for Gemini's own calls but a
Claude-authored tool call has none. The payload log narrows it precisely — a
foreign unsigned tool call in an **older** turn is accepted; the rejection
happens when the request's **latest model turn** is that unsigned foreign call.

Consequences, and these are the rules Stage 1 has to encode:

1. `Gemini → Claude` is legal on any reason; `Claude → Gemini` is legal only on
   `reason: "user"`. The transition table is direction-aware, not symmetric.
2. A mid-turn step down therefore cannot be a cross-provider step down. If we
   want per-call savings inside a turn, the cheap tier has to be a Claude model
   (Haiku 5.5) — a user decision, not an assumption.
3. This is a provider error, so it must be impossible to emit by construction.
   A retry or a caught exception is not an acceptable substitute.
4. The ledger's "a switch is a cache write" rule survives and is now observed:
   T3's first Claude call reported `cacheRead=1310, cacheWrite=1132`, a real
   split, and the read came from a previous Claude prefix, never from Gemini.
5. Pi clamps thinking levels to the physical model: the router asked Gemini for
   `off` and the next request recorded `minimal`. A router level is a request.

Gemini cache **hits** are now observed (2026-12-12 initial-Gemini run:
196,948 cache-read tokens, no write premium). Still unobserved: `reason=retry`
and `reason=direct`.

## 2. Policy thresholds — PROPOSED, not agreed

These were repeated in working notes as if the user had agreed to them. They
had not. Each is **PROPOSED** until confirmed, and none becomes code before
that. The reason beside each is the one sentence to use if asked why that
number and not another.

| # | Rule | Proposed value | One-sentence reason |
|---|---|---|---|
| 1 | Cost ceiling per task, breach pins config B (does not abort) | **$2.00** | $2.00 is about ten full rewrites of a 78k-token prefix at Sonnet 5.5's 5-minute write rate ($2.50/M, so $0.195 each), which is the same prefix churn as the incident that motivated the plugin, so past that point further strong-model calls buy the tail of the task rather than the work. |
| 2 | Floor | **Sonnet 5.5 on `payments/` and `auth/` only** | Those are the two paths where a plausible-but-wrong patch is most expensive to unwind, and Pi's `tool_call` event reports the paths the agent actually edits, so the floor can be applied to touched files instead of to ticket text. |
| 3 | Step down | **after 2 consecutive clean turns** (no failing tool result) | Two clean turns is the shortest available evidence that the agent is in a routine edit loop rather than debugging, and every extra strong-model turn costs 8.0x the cheap model on input and 6.67x on output, so waiting longer spends the saving the router exists to make. |
| 4 | Step up | **3rd edit of the same file region** | Three edits to the same region without success is the cheapest local signal of a loop the cheap model is not escaping, while one or two edits is ordinary iteration that must not force a switch. |
| 5 | Latency gate | **p50 > 12s, p95 > 35s** | Unlike 1–4 this is judgement, not arithmetic: 12s p50 is meant to sit above a normal tool-heavy strong-model turn and 35s p95 at the point a person notices the wait, so it is a placeholder to replace with percentiles from our own first real runs. |

**Measured against one real task (2026-12-11).** A tuning run on
`swe-rebench/a2aproject__a2a-python-472` with Sonnet 5.5 cost **$0.0529612**
over 5 calls (10,397 cache-write + 28,347 cache-read + 12 uncached input +
2,411 output tokens), p50 4.57 s per call, max 8.28 s
(`harness/tuning/OBSERVED-2026-12-11.md`). So rule 1's $2.00 is about **38x**
that task's cost and rule 5's gate would not have fired. The anchor behind
$2.00 was a 78k-token prefix churning ten times; this task's prefix was
10–14k. Both numbers need the user's decision, and the honest framing is that
the ceiling is currently loose rather than calibrated.

Two things worth saying about rule 5 in an interview. First, it is the only
proposed threshold with no arithmetic behind it, and that should be said out
loud rather than hidden. Second, `route()` is handed no duration and
`after_provider_response` carries only status and headers
(`docs/PI_API_1.8.0.md` §1), so the plugin can only time calls itself; a latency
gate therefore decides the **next** call, never the one in flight.

## 3. Harbor injection via a custom Pi subclass (OBSERVED 2026-12-12)

Harbor 0.28.0's Pi adapter has no `--extension` passthrough. `PiOptions` uses
`extra="forbid"`, so `--ak` cannot carry an extension path. The supported path is
a custom agent class: `--agent module.path:ClassName`.

`routed_pi.py` subclasses `harbor.agents.installed.pi.Pi`. Before calling
`super().run()`, it does three things:

1. Copies the repo to a temporary staging directory and uploads that to
   `/tmp/copperline` with `environment.upload_dir`. The staging copy drops
   `.env`, `.git`, `jobs`, `runs`, `__pycache__` and `.venv`, so no API key
   reaches the task container. `node_modules` **must stay**: the policy loader
   imports the `yaml` package at load time, and a container without it fails
   with `Cannot find module 'yaml'` (observed 2026-12-12, job
   `jobs/smoke-routed/2026-12-12__14-59-33`).
2. Rewrites the plugin's default policy and trace paths to absolute
   `/tmp/copperline/...` paths, so the plugin works from the task workdir.
3. Symlinks `/tmp/copperline/plugin/router.ts` into Pi's auto-loaded extension
directories: `/root/.pi/agent/extensions/copperline.ts` and
`/tmp/harbor-pi-agent/extensions/copperline.ts`.

After `super().run()`, it downloads `/tmp/copperline/traces/decisions.jsonl` to
the trial's agent log directory. It also copies the shared Gemini rate-limit
state file into the container before the run and back to the host afterwards.

**Observed inside Harbor** (job `jobs/smoke-routed`, task
`swe-rebench/a2aproject__a2a-python-472`, non-held-out):

- `[router] loaded engine=rule policy=/tmp/copperline/policy/route-policy.yaml`
- `[router] reason=user -> anthropic/claude-sonnet-5-5 effort=low rules=step_down_not_earned`

The plugin loaded and `route()` fired. The first Harbor attempt then failed with
`Virtual model routed/auto routed to anthropic/claude-sonnet-5-5, which has no
credentials` because the key env vars were empty in that job. Sourcing `.env`
before `harbor run` fixed that.

**Observed — full routed model call inside Harbor (2026-12-12).** Evidence in
`harness/harbor-injection/OBSERVED-2026-12-12-smoke.txt`, job
`jobs/smoke-routed/2026-12-12__15-05-30`, Pi 1.8.0, Harbor 0.28.0:

- Five turns, five routing decisions, all `anthropic/claude-sonnet-5-5`
  (`step_down_not_earned` blocked the step down to Gemini).
- The provider answered each turn: `provider=anthropic`, `model=claude-sonnet-5-5`,
  `api=anthropic-messages`, real `responseId` values, `stopReason`
  `tool_use` then `end_turn`.
- Harbor recorded `n_input_tokens=30640`, `n_cache_tokens=22295`,
  `n_output_tokens=1823`, `cost_usd=0.041316`, `exception_info=null`.
- The router receipt reported the same cost (`0.041316`), so the plugin's
  accounting matches the provider's usage on a real run.
- The task's verifier reward was `0.0`. The run proves the routing path only.

The router therefore works end to end inside Harbor: virtual model, decision,
physical dispatch, provider response, usage, cost, trace, receipt.

**Observed locally** (same auto-load path, `pi-dev`, Pi 1.8.0), evidence in
`harness/harbor-injection/OBSERVED-2026-12-12.txt`:

- `[router] env anthropic=true gemini=true`
- Four routing decisions (`reason=user`, then `reason=retry`)
- `traces/decisions.jsonl` written with engine, rule, cost and cache fields.

The local run proves the auto-load shim and the plugin work with real keys. The
Harbor run proves Harbor starts the subclass and the plugin loads inside the
task container.

**Harbor limitations found.**

- No extension flag: injection must use a custom subclass.
- Agent setup installs Pi on every trial. Two smoke runs failed before the agent
  started: one `AgentSetupTimeoutError`, one `NetworkConnectionError` during the
  nvm/npm install. These are infrastructure failures, not plugin failures.
  `routed_pi.py` now retries the install up to 3 times (20 s apart) when it sees
  `NetworkConnectionError`, and smoke runs use
  `--agent-setup-timeout-multiplier 4` (360 s base, 1440 s effective). Setup in
  the successful run took 102 s with no retry.
- The trial uploads the whole repo. Anything that is not excluded by
  `UPLOAD_EXCLUDE` in `routed_pi.py` is visible to the agent under test.
- `--ae` values expand in the caller's shell. If `.env` is not sourced first,
  the keys arrive empty. The job config then stores empty strings.
- A model name like `routed/auto` is not resolvable by LiteLLM. Harbor passes it
  through unchanged; this is expected and harmless for a virtual model.

## 4. Open questions

- Whether a Gemini cache **hit** is reported as `cacheRead` in Pi's usage object
  (only a miss was observed; the field exists and stayed 0).

Full API and price citations live in `docs/PI_API_1.8.0.md`. Both providers'
credentials are plain environment variables (`ANTHROPIC_API_KEY`,
`GEMINI_API_KEY` — `docs/providers.md:35`, `:40`), and the installed bundle has
no dotenv loader, so a `.env` file only works if the shell exports it first.
