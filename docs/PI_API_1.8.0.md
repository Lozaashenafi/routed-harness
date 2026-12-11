# Pi 1.8.0 + provider facts

Read on 2026-12-11 from the installed package and the providers' own pages.
Tags: **DOCUMENTED** (file/line or URL below), **OBSERVED** (I ran it),
**UNVERIFIED** (nobody checked it; not load-bearing).

Installed package root: `/usr/local/lib/node_modules/@earendil-works/pi-coding-agent`
(container `pi-dev`, `node v22.23.5`, `pi 1.8.0`).

---

## 1. Event surface

Turn order — `docs/extensions.md:338-359`:
`context` → `context_with_system` → `before_provider_headers` →
`before_provider_request` → `after_provider_response` →
`provider_stream_event` + `message_start/update/end`.

Tool order — `docs/extensions.md:361-369`:
`tool_execution_start` → `tool_call` → `tool_execution_update` →
`tool_result` → `tool_execution_end`.

| Purpose | Event / hook | Fields | Cite |
|---|---|---|---|
| Before each LLM call, inspect payload | `before_provider_request` | `event.payload` (full request); returning a value **replaces** the payload | `extensions.md:864-881` |
| Before each LLM call, choose model | virtual model `route(request, ctx)` | `reason`, `previous`, `failed`, `state`, `messages`, `signal` | `docs/virtual-models.md` "Route requests" |
| Provider HTTP response | `after_provider_response` | `event.status`, `event.headers`; no token counts | `extensions.md:883-897` |
| Usage | `message_end` | `event.message.usage` on assistant messages | `extensions.md:757-790`; `message-types.md:67-90` |
| Tool call | `tool_call` | `event.toolName`, `toolCallId`, `input` (mutable); return `{block:true}` | `extensions.md:973-1000` |
| Tool result | `tool_result` | `toolName`, `toolCallId`, `input`, `content`, `details`, `isError`, `usage` | `extensions.md:1040-1065` |
| Every finalized call | `tool_execution_end` | use this when `tool_call` was skipped | `extensions.md:369` |
| Compaction | `session_before_compact` → `session_compact` \| `session_compact_failed` | `reason`: `manual` \| `threshold` \| `overflow` | `extensions.md:534-570` |
| Session start | `session_start` | `reason`: `startup` \| `reload` \| `new` \| `resume` \| `fork` | `extensions.md:473-483` |
| Shutdown | `session_shutdown` | `reason`: `quit` \| `reload` \| `new` \| `resume` \| `fork` | `extensions.md:601-610` |
| Model / level changed | `model_select`, `thinking_level_select` | `model`, `previousModel`, `source`; `level`, `previousLevel` | `extensions.md:935-970` |

## 2. Routing surface

`pi.registerVirtualModel({provider, id, name, thinkingLevels, route})` —
`extensions.md:2134-2138`, guide `docs/virtual-models.md`.

- `route()` runs **before every request made with the virtual model** and returns
  `{model, thinkingLevel, state?}`. It must return a **physical** model from
  `ctx.modelRegistry.find(provider, id)`; Pi clamps the thinking level.
- `request.reason`: `user` (first request after a user message), `continuation`
  (after tool results), `retry` (after a failed request, incl. overflow
  compaction), `direct` (outside the agent loop: compaction summary, extension
  calls).
- `state` is JSON-serializable, stored on the session branch, survives
  compaction, follows forks; **ignored for `direct`**.
- "Switching models between turns is allowed but loses the prompt cache."
- A virtual model cannot route to another virtual model.
- Whole-session setters also exist: `pi.setModel(model)` returns `false` without
  credentials (`extensions.md:1957-1969`); `pi.setThinkingLevel(level)` with
  `off|minimal|low|medium|high|xhigh|max` (`extensions.md:1971-1985`).
  CLI: `--model sonnet:high`, `--thinking <level>` (`cli.md:60-72`).

## 3. Commands, files, loading

- `pi.registerCommand(name, {description, handler(args, ctx), getArgumentCompletions?})`
  — `extensions.md:1754-1785`.
- Extensions are Node modules; `node:fs` is available (`extensions.md:184`,
  example at `extensions.md:2219`); they run with the agent account's
  permissions (`security.md:3`).
- Discovery: `~/.pi/agent/extensions/` or `.pi/extensions/`, incl. a
  subdirectory with `index.ts` (`extensions.md:127-134`, `configuration.md:21`).
  Explicit: `pi -e ./path.ts` / `--extension <path>` (`cli.md:193-198`).
- Agent directory can be relocated with `PI_CODING_AGENT_DIR`
  (`configuration.md:9`), which also moves `extensions/`.

## 4. Usage object

Normalized for every provider — `message-types.md:69-90`:

```ts
{ input, output, cacheRead, cacheWrite, cacheWrite1h?, reasoning?, totalTokens,
  cost: { input, output, cacheRead, cacheWrite, total } }
```

- `input` is **uncached input only**. OpenAI adapter:
  `input = max(0, prompt_tokens - cacheRead - cacheWrite)`,
  `cacheRead = prompt_tokens_details.cached_tokens`,
  `cacheWrite = prompt_tokens_details.cache_write_tokens`
  (`dist/bundle/chunks/openai-completions-QZF567FN.js`, `parseChunkUsage`).
- Anthropic adapter: `cacheWrite = cache_creation_input_tokens`,
  `cacheWrite1h = cache_creation.ephemeral_1h_input_tokens`,
  `cacheRead = cache_read_input_tokens` (Anthropic stream mapper in `dist/bundle/chunks/`).
- `reasoning` is already included in `output` (`message-types.md:90`).
- Harbor's adapter agrees: `prompt_tokens = input + cacheRead + cacheWrite`
  (`harbor/agents/installed/pi.py:737-745`).
- Gemini mapping: **UNVERIFIED**. Pi's Gemini adapter was not read line by line;
  do not claim how `cached_content_token_count` is mapped until observed.

## 5. Compaction

`docs/compaction.md:32-45`: triggers when
`contextTokens > contextWindow - reserveTokens`; `reserveTokens` default
**16384**, `keepRecentTokens` default **20000**, both configurable in
`~/.pi/agent/settings.json` or `<project-dir>/.pi/settings.json`. Checked after
tools finish, during `prepareNextTurn`, and before a new user prompt.

## 6. Harbor 0.28.0

Source: `~/.local/share/uv/tools/harbor/lib/python3.12/site-packages/harbor/`.

- Install: `npm install -g --ignore-scripts
  @earendil-works/pi-coding-agent@<version>` after nvm Node
  (`agents/installed/pi.py`, `install()`).
- Run: `pi --print --mode json --session-dir /logs/agent/pi/sessions
  --provider P --model M [--extension X]...`, prompt on stdin; filtered output to
  `/logs/agent/pi.txt` (`pi.py:run`).
- `--extension` is only ever added by Harbor for its own MCP adapter and
  max-turns extension. `PiOptions` is `extra="forbid"`
  (`agents/options.py:53`) and `harbor agent schema pi` exposes no extra-args
  field, so an arbitrary `--ak` cannot pass a plugin path.
- Logs: agent writes go to `environment_logs_dir`, default
  `EnvironmentPaths.agent_dir` = `/logs/agent` (`agents/base.py:163`,
  `models/trial/paths.py:14-41`), which is synced to
  `trial_dir/agent/` on the host (`trial/trial.py:820-840`). **This is the
  directory to write traces to.**
- Custom agent classes are accepted via `--agent module.path:ClassName`
  (`harbor run --help`). Injecting the plugin by subclassing `Pi` is
  **UNVERIFIED** until Stage 4.
- `PI_CODING_AGENT_DIR=/tmp/harbor-pi-agent` is set **only** when a custom base
  URL or MCP server is used (`pi.py:run`), which relocates the extension
  directory. A direct Anthropic/OpenAI key path leaves the default agent dir.

## 7. Provider support in Pi 1.8.0 (the 4(a) check)

Both providers are first-class. Quotes, with file and line:

- **Anthropic:** `docs/providers.md:35` — `| Anthropic | ANTHROPIC_API_KEY |`.
  `docs/providers.md:27-28` shows `export ANTHROPIC_API_KEY=sk-ant-...` then `pi`.
  Auto-detected model ids exist in the bundled catalogue (`dist/`), including
  `claude-sonnet-5-5`, `claude-sonnet-5.5`, `claude-haiku-5-5`,
  `claude-opus-5-5`.
- **Google Gemini:** `docs/providers.md:40` — `| Google Gemini | GEMINI_API_KEY |`.
  Catalogue ids include `gemini-3.1-flash-lite`, `gemini-3-flash-preview`,
  `gemini-2.5-flash`, `gemini-3.8-flash`, `gemini-4-neon`.
- Authentication is either `/login` (OAuth or API key, saved to `auth.json`) or
  an environment variable (`providers.md:5-8`, `:22-30`). `auth.json` holds
  secrets and must not be committed (`providers.md:20`).
- **There is no Anthropic subscription row** in `docs/subscriptions.md`
  "Supported subscriptions" (ChatGPT, Copilot, Kimi, Meta, SuperGrok,
  OpenCode, Z.AI, Qwen, Xiaomi). So Claude in Pi 1.8.0 means an API key, not a
  Claude Pro/Max sign-in. Confirmed by absence, and worth stating that way.
- Exact catalogue ids must still be confirmed with `pi --list-models` once a key
  is present; `--list-models` is empty without credentials (OBSERVED
  2026-12-11). Model ids in the catalogue use both hyphen and dotted spellings.

## 8. Provider pricing — read 2026-12-11

USD per 1M tokens. Quote these rows directly; do not derive a multiplier the
page does not state.

**Anthropic** — https://platform.claude.com/docs/en/about-claude/pricing
(read 2026-12-11).

| Model | Input | 5m write | 1h write | Cache hit | Output |
|---|---|---|---|---|---|
| Claude Sonnet 5.5 | $2.00 | $2.50 | $4.00 | $0.10 (0.05x) | $10.00 |
| Claude Opus 5.5 | $4.00 | $5.00 | $8.00 | $0.20 (0.05x) | $20.00 |
| Claude Haiku 5.5 ≤100K | $0.10 | $0.125 | $0.20 | $0.01 | $0.50 |
| Claude Haiku 5.5 >100K | $0.50 | $0.625 | $1.00 | $0.05 | $2.50 |

Cache multipliers, same page, "Prompt caching" table: 5-minute write
**1.25x** base input, 1-hour write **2x**, cache read **0.1x** on most models and
**0.05x** on Sonnet 5.5 / Opus 5.5. Long context: Claude 4.6 and later (except
Haiku 5.5) include the full 1M window at standard per-token rates; Haiku 5.5 is
priced by prompt length and re-prices a whole request above 100K input tokens.

**Google Gemini** — https://cloud.google.com/vertex-ai/generative-ai/pricing
(read 2026-12-11). ≤200K input; >200K roughly doubles.

| Model | Input | Cached input | Output | Cache storage |
|---|---|---|---|---|
| Gemini 3.1 Pro Preview | $2.00 | $0.20 | $12.00 | $4.5/M tok-hr (explicit) |
| Gemini 3 Flash Preview | $0.50 | $0.05 | $3.00 | $1/M tok-hr |
| Gemini 3.1 Flash-Lite Preview | $0.25 | $0.03 | $1.50 | $1/M tok-hr |
| Gemini 2.5 Pro | $1.25 | $0.13 | $10.00 | $4.5/M tok-hr |
| Gemini 2.5 Flash | $0.30 | $0.03 | $2.50 | $1/M tok-hr |

Caching rules: https://ai.google.dev/gemini-api/docs/caching (read 2026-12-11).

- Implicit caching is on by default for Gemini 2.5 and newer. "You pay no
  storage fees and no cache-write surcharges." A miss is billed at the full
  input rate; there is **no write premium to price**.
- Cache hits: "95% less on Gemini 4 models and up to 90% less on Gemini 3 and
  2.5 models."
- Minimum prefix: 4,096 tokens (Gemini 3/4), 2,048 (2.5).
- Retention: best-effort, up to 24h in memory; Gemini 4 may keep evicted
  prefixes on SSD up to 12h. No guaranteed window.
- "Changing `thinking_level` invalidates 100% of the prefix because it
  serializes first."
- Gemini 4 recomputes a trailing 2,050-token window every request; a follow-up
  adding fewer than 2,050 tokens reprocesses that tail at the standard rate.
- Explicit caches exist only on Gemini 3 / 2.5 via `generateContent`; Gemini 4
  and the Interactions API are implicit-only.

**OpenAI** — https://developers.openai.com/api/docs/pricing (read 2026-12-11).
Not in the final configuration; recorded because the page was read and so no one
has to fetch it again. Short context ≤272K; long context doubles the rates.

| Model | Input | Cached input | Output | 30m write | 12h write |
|---|---|---|---|---|---|
| gpt-6.1-sol | $2.00 | $0.10 | $10.00 | $2.50 | $5.00 |
| gpt-6.1-terra | $1.00 | $0.05 | $5.00 | $1.25 | $2.50 |
| gpt-6-luna | $0.10 | $0.01 | $0.50 | $0.125 | $0.25 |
| gpt-6.2-sol | $2.00 | $0.10 | $10.00 | $2.50 | $5.00 |
| gpt-6.2-astra | $8.00 | $0.40 | $40.00 | $10.00 | $20.00 |

Cache-write behaviour: https://developers.openai.com/api/docs/guides/prompt-caching
— 30m write 1.25x uncached input, 12h write 2.5x; "Cache-write pricing is not an
additive fee." Minimum cacheable prefix 1,024 tokens for GPT-5.6+.

**Google Gemini** — https://cloud.google.com/vertex-ai/generative-ai/pricing
(read 2026-12-11). ≤200K input; >200K roughly doubles.

| Model | Input | Cached input | Output | Cache storage |
|---|---|---|---|---|
| Gemini 3.1 Pro Preview | $2.00 | $0.20 | $12.00 | $4.5/M tok-hr (explicit) |
| Gemini 3 Flash Preview | $0.50 | $0.05 | $3.00 | $1/M tok-hr |
| Gemini 3.1 Flash-Lite Preview | $0.25 | $0.03 | $1.50 | $1/M tok-hr |
| Gemini 2.5 Pro | $1.25 | $0.13 | $10.00 | $4.5/M tok-hr |
| Gemini 2.5 Flash | $0.30 | $0.03 | $2.50 | $1/M tok-hr |

Caching rules: https://ai.google.dev/gemini-api/docs/caching (read 2026-12-11).

- Implicit caching is on by default for Gemini 2.5 and newer. "You pay no
  storage fees and no cache-write surcharges." A miss is billed at the full
  input rate; there is **no write premium to price**.
- Cache hits: "95% less on Gemini 4 models and up to 90% less on Gemini 3 and
  2.5 models."
- Minimum prefix: 4,096 tokens (Gemini 3/4), 2,048 (2.5).
- Retention: best-effort, up to 24h in memory; Gemini 4 may keep evicted
  prefixes on SSD up to 12h. No guaranteed window.
- "Changing `thinking_level` invalidates 100% of the prefix because it
  serializes first."
- Gemini 4 recomputes a trailing 2,050-token window every request; a follow-up
  adding fewer than 2,050 tokens reprocesses that tail at the standard rate.
- Explicit caches exist only on Gemini 3 / 2.5 via `generateContent`; Gemini 4
  and the Interactions API are implicit-only.

## 9. Strongest / cheapest ratio check (required ≥3x)

Config A is Claude Sonnet 5.5. Against each candidate for config B, using the
rows above (no derived numbers):

| Candidate cheap model | Input ratio | Output ratio | Cached-read ratio |
|---|---|---|---|
| gemini-3.1-flash-lite | 8.00x | 6.67x | 3.33x |
| gemini-3-flash-preview | 4.00x | 3.33x | 2.00x |
| gemini-2.5-flash | 6.67x | 4.00x | 3.33x |
| claude-haiku-5-5 (≤100K) | 20.0x | 20.0x | 10.0x |

Every candidate clears 3x on input and output. **gemini-3-flash-preview fails
the cached-read check at 2.0x** ($0.10 vs $0.05); gemini-3.1-flash-lite clears it
at 3.33x ($0.10 vs $0.03). If the router's savings come mostly from cached
prefixes, that is the dimension that matters, so Flash-Lite is the safer
config B. This is a fact about the price rows, not a judgement about quality.

## 10. Design consequences

1. **"A switch is a cache write" holds on Anthropic, not on Gemini.**
   Anthropic: 1.25x write (5m) or 2x (1h), read 0.05x on Sonnet 5.5. Gemini
   implicit: no write premium, full input on a miss, ~0.10x on a hit. A single
   global 1.25x constant would over-charge every Gemini switch. The ledger must
   read a per-provider, per-operation price row.
2. **A cross-provider switch always pays a full write on the Claude side and a
   full uncached read on the Gemini side.** Neither provider can read the
   other's cache, so estimate_switch must assume zero reuse across providers.
   This is why item 4(b) matters before any cross-provider routing ships.
2. **Ledger key still needs `(provider, model, effort, prefix_hash)`.** Effort
   invalidation is documented for both providers (Gemini explicitly; OpenAI
   through rewritten hidden reasoning instructions, per `interim/SOURCES.md`).
3. **Lifetimes differ.** Anthropic 5m default (refresh on use) or 1h opt-in;
   Gemini best-effort ≤24h with no explicit write. "Cold" needs a per-provider
   lifetime, and a Gemini "warm" claim must be labelled best-effort.
4. **Long-context tiers are a ceiling input.** Gemini over 200K roughly doubles
   input price; Haiku 5.5 re-prices a whole request above 100K. A cost ceiling
   per task must know which tier the task is in.
5. **Pi exposes the per-call hook directly** (`route()` per request with a
   reason), which is stronger than `setModel` and matches the brief's
   "per LLM call".

## 11. UNVERIFIED

- Gemini usage mapping in Pi (`cached_content_token_count` → `cacheRead`?).
- Whether a `route()`-chosen model is actually the one sent, and whether it
  changes at the next call mid-run — Stage 4's mock-provider test.
- `toolCall.arguments` shape inside `request.messages` (the installed
  `examples/extensions/jev-router.ts` filters on `role === "toolResult" &&
  toolName`, which confirms results are readable, not the call arguments).
- Harbor plugin injection by subclassing `Pi`.
- Whether the `pi` model catalogue ids match the pricing-page ids exactly
  (`pi --list-models` is empty until a key is configured).
