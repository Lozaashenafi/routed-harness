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

Still unobserved: a Gemini cache **hit** (prefixes were under the 4,096-token
minimum), `reason=retry`, and `reason=direct`.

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

## 3. Open questions

- Whether a Gemini cache **hit** is reported as `cacheRead` in Pi's usage object
  (only a miss was observed; the field exists and stayed 0).
- Whether a Harbor-run Pi picks up a plugin from a custom agent subclass.

Full API and price citations live in `docs/PI_API_1.8.0.md`. Both providers'
credentials are plain environment variables (`ANTHROPIC_API_KEY`,
`GEMINI_API_KEY` — `docs/providers.md:35`, `:40`), and the installed bundle has
no dotenv loader, so a `.env` file only works if the shell exports it first.
