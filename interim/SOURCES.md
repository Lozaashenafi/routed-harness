# SOURCES

All pages read on 2026-12-08 unless stated. Tags: `[DOCUMENTED]` = provider/author docs; `[OBSERVED]` = something run locally with evidence recorded; `UNVERIFIED` = not established yet, must not be used as fact.

## Prompt caching prices A (Anthropic)

- **Alias:** `Prompt caching prices A (Anthropic)`
- **What it says:**
  - Default cache lifetime is 5 minutes; the lifetime is refreshed each time the cached content is used. "The cache is refreshed for no additional cost each time the cached content is used."
  - 1-hour TTL is opt-in via `cache_control.ttl = "1h"`.
  - Write: 1.25x base input for 5-minute TTL, 2x for 1-hour TTL. Writes are not free.
  - Read: 0.1x base input on most models; 0.05x on Opus 5.5 and Sonnet 5.5; 0.025x on Fable 5.1/5.2 and Mythos 5.1/5.2.
  - Minimum cacheable prefix is per model: 512 / 1,024 / 2,048 / 4,096 tokens (see table in Step 1 output).
  - Thinking config is rendered into the prompt: changing it "always invalidates message blocks"; changing `output_config.effort` "can invalidate message blocks, and on some models tool and system caches too".
  - Usage fields: `input_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`, `cache_creation.ephemeral_5m_input_tokens`, `cache_creation.ephemeral_1h_input_tokens`.
  - **Prefix identity** (the sentence Incident 4 uses): "Because the hash is cumulative, covering everything up to and including the breakpoint, changing any block at or before the breakpoint produces a different hash on the next request." — Anthropic, *Prompt caching*, "Structuring your prompt" → "How automatic prefix checking works", https://platform.claude.com/docs/en/build-with-claude/prompt-caching (read 2026-12-08). Its consequence for a rewritten message array: the next request's hash differs, so the prior entry is not read.
  - Model-switch behavior is **not** stated on the API prompt-caching page. The only Anthropic statement found is in the Claude Code docs: "Each model has its own cache." (product-level, not the raw API contract). See the cache-diagnostics entry below for a later API-level statement.
  - The API page's own account of cache identity works against a model-scoped cache: keys are "a cryptographic hash of the prompts up to the cache control point", and the isolation list names organizations and, on some platforms, workspaces — not models. Recorded as `UNVERIFIED` and not used as a load-bearing fact.
  - **Output rates** (needed for all-in cost, added 2026-12-08): Claude Sonnet 5.5 output $10 / MTok; Claude Opus 5.5 output $20 / MTok. Opus 5.5 base $4, 5 m write $5, 1 h write $8, hit $0.20 (0.05x, footnote 2 of the pricing page). Sonnet 5.5 base $2, 5 m write $2.50, 1 h write $4, hit $0.10.
- **URLs:**
  - https://platform.claude.com/docs/en/build-with-claude/prompt-caching
  - https://platform.claude.com/docs/en/about-claude/pricing
  - https://code.claude.com/docs/en/prompt-caching
- **Date read:** 2026-12-08
- **Tag:** `[DOCUMENTED]`; the model-switch row is `NOT DOCUMENTED` at API level.

## Prompt caching prices B (OpenAI)

- **Alias:** `Prompt caching prices B (OpenAI)`
- **What it says:**
  - GPT-5.6 and later: minimum lifetime 30 minutes by default or 12 hours via `prompt_cache_options.ttl`; 30-minute write is 1.25x uncached input, 12-hour write is 2.5x. "Cache-write pricing is not an additive fee."
  - Read charge 0.1x uncached input; 0.05x on GPT-6.2 Astra, GPT-6.2 Sol, GPT-6.1 Sol, GPT-6.1 Terra.
  - Refresh: "A 30-minute read refreshes coverage to at least 30 minutes after that read." A 12-hour entry is not restarted by a read.
  - Earlier models: `prompt_cache_retention` = `in_memory` (~5–10 min idle, up to 1 hour) or `24h` (typically ~30 min, up to 24 hours); no additional cache-write charge.
  - Minimum cacheable prefix: 1,024 visible input tokens for GPT-5.6 and later; varies by request settings for earlier models.
  - Model change: only "A different model can use different weights and caching behavior." No guarantee of a hit, no explicit invalidation sentence.
  - Reasoning effort: changing it "Can change model-side reasoning instructions"; supported models offer a `configuration_update` input item that preserves the prefix. Changing top-level `reasoning.effort` "can rewrite instructions in the hidden system instructions".
  - Usage fields: `input_tokens_details.cached_tokens`, `cache_write_tokens`, `cache_write_tokens_details.ttl_30m_tokens`, `.ttl_12h_tokens`; Chat Completions: `prompt_tokens_details.cached_tokens`.
- **URLs:**
  - https://developers.openai.com/api/docs/guides/prompt-caching
  - https://developers.openai.com/api/reference/resources/responses
- **Date read:** 2026-12-08
- **Tag:** `[DOCUMENTED]`

## Cache diagnostics (Anthropic)

- **Alias:** `Cache diagnostics (Anthropic)`
- **What it says:** The API can compare consecutive requests and report where the prefix diverged. Its `model_changed` row reads: "The model differs from the previous request … **The cache is per-model.**" This is an API-level Anthropic statement that a model change costs a cache miss — stronger than the Claude Code product page used earlier.
- **URL:** https://platform.claude.com/docs/en/build-with-claude/cache-diagnostics
- **Date read:** 2026-12-08
- **Tag:** `[DOCUMENTED]`
- **Status in this draft:** recorded, **not yet used**. Incident 1 still tags the model-switch mechanism `UNVERIFIED` per the review directive that rests it on the brief's premise and on effort invalidation. This entry is the evidence that would justify upgrading that tag; the decision is the user's.

## Pi compaction

- **Alias:** `Pi compaction`
- **What it says:**
  - Auto-compaction triggers when `contextTokens > contextWindow - reserveTokens`; `reserveTokens` defaults to **16,384** and is configurable in `~/.pi/agent/settings.json` or `<project-dir>/.pi/settings.json`. `compaction.keepRecentTokens` defaults to 20,000.
  - During a multi-turn run, Pi checks the projected context after tools finish and their results are appended, before starting the next assistant response, and compacts during `prepareNextTurn`. It also checks before a new user prompt.
  - Compaction summarizes older messages and keeps a recent tail, so the message array is rewritten and the cached prefix no longer matches.
  - Extensions can observe and intercept it: `session_before_compact` (cancellable; `reason` is `"manual" | "threshold" | "overflow"`), `session_compact`, `session_compact_failed`; `ctx.compact()` triggers it manually.
- **URLs:**
  - https://docs.pi.dev/latest/compaction
  - https://docs.pi.dev/latest/extensions
  - https://pi.dev/docs/latest/settings
- **Date read:** 2026-12-08
- **Tag:** `[DOCUMENTED]` for the mechanism and the event names. **Caveat:** the pages are the unversioned `latest` channel, not pinned to 1.8.0, so whether 1.8.0 exposes `session_compact` is **UNVERIFIED** until checked against the installed package.

## Pi extensions

- **Alias:** `Pi extensions`
- **What it says:** Extensions are TypeScript modules loaded into the Pi process. They can subscribe to lifecycle/model/tool events, register tools and commands (`pi.registerTool`, `pi.registerCommand`), and inject context. Extensions are auto-discovered from `~/.pi/agent/extensions/` or `.pi/extensions/`, and the project-local directory loads only after the project is trusted. Extensions run with full process permissions.
- **URLs:**
  - https://docs.pi.dev/latest/extensions
  - https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/extensions.md
- **Date read:** 2026-12-08
- **Tag:** `[DOCUMENTED]` — caveat: these pages are the current docs, **not** pinned to 1.8.0. The 1.8.0 API surface must be confirmed against the installed package before any claim depends on it.

## pi-model-staging

- **Alias:** `pi-model-staging`
- **What it says:** UNVERIFIED. No source located yet; I will not describe its contents until you point me at the page or file.
- **URL:** UNVERIFIED (needed from you)
- **Date read:** —
- **Tag:** `UNVERIFIED`

## Jev injection report 2026

- **Alias:** `Jev injection report 2026`
- **What it says:** UNVERIFIED. No public source located. If this is an internal Copperline document or a report you hold, give me the file or link and I will quote it; if it is meant to be a public report, the exact title or author would help.
- **URL:** UNVERIFIED (needed from you)
- **Date read:** —
- **Tag:** `UNVERIFIED`

## Brier 1950

- **Alias:** `Brier 1950`
- **What it says:** Introduces the probability/Brier score for verifying probabilistic forecasts — the quadratic scoring rule used for grading predictions.
- **Reference:** Brier, G. W. (1950). "Verification of Forecasts Expressed in Terms of Probability." *Monthly Weather Review*, 78(1), 1–3.
- **URL:** https://doi.org/10.1175/1520-0493(1950)078<0001:VOFEIT>2.0.CO;2
- **Date read:** 2026-12-08
- **Tag:** `[DOCUMENTED]`

---

## Full references

1. **Prompt caching prices A (Anthropic)** — Anthropic, *Prompt caching*, https://platform.claude.com/docs/en/build-with-claude/prompt-caching (read 2026-12-08); Anthropic, *Pricing*, https://platform.claude.com/docs/en/about-claude/pricing (read 2026-12-08); Anthropic, *How Claude Code uses prompt caching*, https://code.claude.com/docs/en/prompt-caching (read 2026-12-08).
2. **Prompt caching prices B (OpenAI)** — OpenAI, *Prompt caching*, https://developers.openai.com/api/docs/guides/prompt-caching (read 2026-12-08); OpenAI, *Responses API reference*, https://developers.openai.com/api/reference/resources/responses (read 2026-12-08).
3. **Pi extensions** — Earendil Works, *Extensions*, https://docs.pi.dev/latest/extensions and https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/extensions.md (read 2026-12-08; not pinned to 1.8.0).
4. **pi-model-staging** — UNVERIFIED, source not yet supplied.
5. **Jev injection report 2026** — UNVERIFIED, source not yet supplied.
6. **Brier 1950** — Brier, G. W., *Verification of Forecasts Expressed in Terms of Probability*, Monthly Weather Review 78(1):1–3, https://doi.org/10.1175/1520-0493(1950)078<0001:VOFEIT>2.0.CO;2 (read 2026-12-08).
7. **Cache diagnostics (Anthropic)** — Anthropic, *Cache diagnostics*, https://platform.claude.com/docs/en/build-with-claude/cache-diagnostics (read 2026-12-08).
8. **Pi compaction** — Earendil Works, *Compaction Reference*, https://docs.pi.dev/latest/compaction; *Settings Reference*, https://pi.dev/docs/latest/settings (read 2026-12-08; `latest` channel, not pinned to 1.8.0).
