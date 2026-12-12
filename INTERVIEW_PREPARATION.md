# Interview Preparation — Routed Harness

A study and defence guide for the Pi model-router project in this repository.
Everything here is based on the code and artifacts in this repo. Where the
evidence is partial, this document says so instead of filling the gap.

## How to read the evidence labels

| Label | Meaning |
|---|---|
| **Implemented** | The code exists in this repo and is wired into the runtime path. |
| **Tested** | An automated test in this repo exercises it and passes locally. |
| **Verified / Observed** | A real run produced an artifact in `jobs/`, `harness/`, or `traces/` that shows it. |
| **Proposed** | A threshold or policy value that is a default, not an agreed or calibrated number. |
| **Gap / Unverified** | Not proven, not exercised, or explicitly incomplete. Do not claim it as a result. |

Test status on the current workspace (run locally, 2026-12-12):

- `npm test` → **126 tests, 126 pass, 0 fail**.
- Python harness tests → **7 pass**, but only when Harbor is on `PYTHONPATH`
  (without it, `import harbor` fails). Command used:
  `PYTHONPATH=/home/loza/.local/share/uv/tools/harbor/lib/python3.12/site-packages python3 -m unittest tests.test_routed_pi_env -v`
- `python3 harness/benchmark/preflight.py` → **READY, all checks pass**. The
  preflight makes no API calls.

The single most important honest sentence for an interview:

> The routing path works end to end, and the accounting matches real provider
> usage. The benchmark does **not** yet show a quality win or a cost win: only
> one of five held-out tasks was run, every configuration scored reward 0, and
> the routed configuration never actually switched models on that task.

---

## 1. Project overview

### 1.1 The problem

A coding agent makes many LLM calls per task. Some calls are routine file
reading or small edits; others are the hard debugging step. Running every call
on the strongest model is simple but expensive. Running everything on a cheap
model is cheaper but can fail or loop.

A naive "just switch to the cheap model" design also has two hidden costs:

1. **Prompt-cache cost.** Providers cache a prompt prefix. A cached read is much
   cheaper than a fresh write. Changing model or reasoning effort can force a
   fresh write, so a switch that looks cheap per token can cost more all-in.
2. **Provider compatibility.** A conversation that contains tool calls from one
   provider may be rejected by another. In this project, Google Gemini 3
   rejected a mid-turn continuation whose latest assistant turn held Claude
   tool calls without Gemini's `thoughtSignature`.

The project asks: can a router choose model and reasoning effort **per LLM
call**, enforce safety and cost policy, price the switch honestly, and prove the
result on held-out software-engineering tasks?

### 1.2 The goal

Build a Pi 1.8.0 extension that:

- chooses the physical model and thinking level before every request;
- separates **decision** (which model to propose) from **policy** (what is
  allowed);
- refuses illegal cross-provider transitions by construction;
- estimates the cost of staying versus switching using per-provider prices;
- records every decision and a per-task receipt;
- respects the Gemini free-tier rate limit;
- runs inside Harbor and is compared against pinned-strong and pinned-cheap
  baselines on five held-out SWE-rebench tasks.

### 1.3 What was actually built

| Area | Status | Evidence |
|---|---|---|
| Virtual model + per-request `route()` | Implemented, tested, verified | `plugin/router.ts:180-353`; mock and real runs |
| Rule-based engine | Implemented, tested, default | `src/engines/rule-based.ts`; `createEngine("rule")` |
| Feature-scorer engine (alternative) | Implemented, tested, not default | `src/engines/feature-scorer.ts` |
| YAML policy loader + validation | Implemented, tested | `src/policy/loader.ts`; 11 loader tests |
| Policy evaluator (floor, ceiling, step-up/down, transitions) | Implemented, tested, verified in Harbor traces | `src/policy/evaluator.ts`; `tests/adaptive.test.ts`; job traces |
| Cross-provider history guard | Implemented, unit/mock tested, **not verified against a real provider after the fix** | `src/policy/history.ts`; `tests/mock-provider.test.ts` |
| Cost estimator (stay vs switch) | Implemented, unit tested, **trace-only, not a decision input** | `src/cost/estimator.ts`; fixed prefix assumptions in `plugin/router.ts:263-272` |
| Receipt and actual cost accounting | Implemented, tested, verified | `plugin/router.ts:392-418`; matches Harbor cost on real runs |
| Rate limiter (requests + tokens, shared state) | Implemented, unit/mock tested, observed working in one real run (B2) | `src/rate/limiter.ts`; `tests/mock-provider.test.ts`; B2 trace |
| 0600 secrets file loader | Implemented, unit tested, observed in Harbor | `src/secrets/loader.ts`; `routed_pi.py:102-114` |
| Harbor injection via `RoutedPi` subclass | Implemented, verified on real runs | `routed_pi.py`; `harness/harbor-injection/OBSERVED-*` |
| Latency gate | **Not implemented**; config is loaded and validated but never enforced | `latency_gate` appears only in loader/types/preflight |
| Full 15-run benchmark | **Not completed** | Only one held-out task has attempts under `jobs/official/` |

### 1.4 Technologies used

- **TypeScript on Node 22**, run with Node's native test runner and
  `--experimental-strip-types` (no build step).
- **YAML** (`yaml` npm package) for policy.
- **Python 3.12** for the Harbor agent subclass and preflight checks.
- **Harbor 0.28.0** as the benchmark runner and task container manager.
- **Pi 1.8.0** (`@earendil-works/pi-coding-agent`) as the coding agent.
- **Docker** task containers, with the repo uploaded to `/tmp/copperline`.
- **Anthropic Claude Sonnet 5.5** (`anthropic/claude-sonnet-5-5`) as the strong
  model and **Google Gemini 3.1 Flash-Lite**
  (`google/gemini-3.1-flash-lite`) as the cheap model, as named in this repo.
- **SWE-rebench** tasks from Harbor's package registry.

### 1.5 Architecture

```text
Host machine
  run_config.sh
    - loads .env
    - sets ROUTE_* limits
    - calls `harbor run ... --agent routed_pi:RoutedPi`
        |
        v
  Harbor trial (Docker task container)
    RoutedPi.install()  -> installs Pi 1.8.0 (retries network failures)
    RoutedPi.run()
      - copies repo to staging, drops .env/.git/jobs/runs/traces
      - uploads repo to /tmp/copperline
      - uploads provider keys as /tmp/copperline/secrets/agent.env (0600)
      - symlinks /tmp/copperline/plugin/router.ts into Pi's extension dirs
      - copies shared Gemini rate-limit state into the container
      - runs Pi with `--model routed/auto`
        |
        v
  Pi 1.8.0 (task container)
    loads the auto-linked extension
    for each request:
      virtual model `routed/auto`.route(request, ctx)
        -> engine.recommend(signals)
        -> estimateSwitchCost(...)          (observability)
        -> evaluatePolicy(...)              (hard rules)
        -> historyCompatibleWithTarget(...) (provider guard)
        -> ProviderRateLimiter.acquire(...) (Gemini only)
        -> physical model + thinking level
      provider call (Anthropic or Google)
      message_end -> usage/cost -> router state + JSONL trace
    session_shutdown -> receipt
        |
        v
  RoutedPi downloads traces/decisions.jsonl and the shared rate state
  Harbor verifier runs the task's tests -> reward + fail/pass report
```

### 1.6 Repository map

| Path | Purpose |
|---|---|
| `plugin/router.ts` | The Pi extension. Registers the virtual model, handles events, commands, trace, receipt. |
| `src/policy/` | Policy types, YAML loader/validator, evaluator, cross-provider history guard. |
| `src/engines/` | Decision engines: deterministic rule engine and weighted feature scorer. |
| `src/cost/` | Price-row cost estimator, cache state helpers, context helpers. |
| `src/rate/` | Sliding-window request + input-token rate limiter with shared JSON state. |
| `src/secrets/` | 0600 secrets file parser/loader. |
| `routed_pi.py` | Harbor `Pi` subclass that injects the plugin, secrets, policy, trace, and rate state. |
| `policy/route-policy.yaml` | Production policy: models, floors, ceiling, thresholds, prices, transitions. |
| `harness/benchmark/` | Preflight and one-trial runner for the A/B/Best matrix. |
| `harness/mock/` | Local OpenAI-compatible mock proving that mid-run model changes reach the wire. |
| `harness/real-provider/` | Real cross-provider switch experiments and observations. |
| `harness/harbor-injection/` | Evidence of the plugin running inside Harbor. |
| `tests/` | TypeScript integration tests and Python harness tests. |
| `jobs/` | Actual Harbor trial artifacts (configs, logs, traces, verifier reports). |
| `traces/` | Local routing trace. Not uploaded into task containers. |
| `docs/PI_API_1.8.0.md` | Verified Pi/Harbor/provider API and price facts. |

Relevant docs: `README.md`, `DESIGN.md`, `POLICY.md`, `HELDOUT.md`,
`RESULTS.md`, `FAILURES.md`, `CLAIMS.md`, `KNOWN_GAPS.md`, `MEMO.md`.

---

## 2. How it works: the full request and routing lifecycle

### 2.1 Setup before the agent runs

1. `run_config.sh` loads `.env`, exports `ROUTE_*` settings, and starts Harbor
   with `-a routed_pi:RoutedPi -m routed/auto`.
2. Harbor installs Node 22 and `@earendil-works/pi-coding-agent@1.8.0` in the
   task container. `RoutedPi.install` retries up to 3 times when it sees
   `NetworkConnectionError` (`routed_pi.py:138-151`).
3. `RoutedPi.run` copies the repo to a temp staging directory and uploads it to
   `/tmp/copperline`. The upload excludes `.env`, `.git`, `jobs`, `runs`,
   `traces`, `__pycache__`, and `.venv` (`routed_pi.py:46-56`). `node_modules`
   stays because the policy loader imports `yaml`.
4. It patches the plugin's default policy and trace paths to absolute
   `/tmp/copperline/...` paths (`routed_pi.py:192-213`).
5. It deletes any stale trace inside the container.
6. It copies the shared Gemini rate-limit state into the container, if present.
7. It symlinks `/tmp/copperline/plugin/router.ts` into
   `/root/.pi/agent/extensions/copperline.ts` and
   `/tmp/harbor-pi-agent/extensions/copperline.ts` so Pi auto-loads it.
8. It writes provider keys to `/tmp/copperline/secrets/agent.env`, mode 0600,
   and sets `ROUTE_SECRETS_PATH`. The keys are not passed on a command line.
9. It applies the non-secret router env through Harbor's
   `environment.scoped_exec_env`, then calls `Pi.run`.
10. After the run, it downloads the trace and the rate-limit state.

### 2.2 One LLM call, step by step

Pi calls the virtual model's `route(request, ctx)` before every request.

1. **Rehydrate state.** `request.state` is merged into a fresh default state
   (`plugin/router.ts:186-188`). State is JSON-serializable session state.
2. **Pinned mode?** If `ROUTE_DISABLED=1`, the router returns the pinned
   physical model, applies the Gemini limiter if relevant, records a
   `"engine": "pinned"` trace line, and returns. No routing rules run.
3. **User-turn bookkeeping.** On `reason === "user"`:
   - if the previous turn did not fail and at least one turn had elapsed,
     `cleanTurns += 1`;
   - clear `lastTurnFailed`;
   - `turnsElapsed += 1`;
   - reset `sensitivePathsTouched` and `repeatedEdits`.
4. **Compute signals.** `failedCommands`, `failedTests`, `repeatedEdits`,
   `lackOfProgress`, `complexity`, `costSoFar`, `cleanTurns`,
   `sensitivePathsTouched`, `turnsElapsed`, and the current model.
5. **Engine proposes.** The rule engine returns a model and effort. It wants the
   strong model on failed commands/tests, repeated edits, lack of progress, high
   complexity, or sensitive paths. Otherwise it proposes cheap at low effort.
6. **Estimate cost.** `estimateSwitchCost` compares staying on the current model
   with switching to the proposal, using policy price rows. This is written to
   the trace but **does not change the decision**.
7. **Policy evaluates.** Rules are applied in a fixed order:
   allowlist → cost ceiling → sensitive-path floor → step-up → step-down gating
   → transition legality (`src/policy/evaluator.ts:38-105`).
8. **History guard.** If the target is Gemini and the latest assistant turn has
   unsigned tool calls, the switch is blocked and the current model stays
   (`src/policy/history.ts:50-83`).
9. **Resolve physical model.** `ctx.modelRegistry.find(provider, id)`. If the
   model does not exist, `route()` throws; no trace line is fabricated.
10. **Rate limit.** Only Gemini calls go through `limiter.acquire`. The limiter
    delays the call until a request and input-token slot is free; it never drops
    the call. The wait is recorded as `rateLimitWaitMs`.
11. **Return** `{ model, thinkingLevel, state }`. Pi dispatches to the physical
    provider and clamps the thinking level to what that model supports.
12. **Usage accounting.** On `message_end`, the router adds `usage.cost.total`
    and the token fields to state. For Gemini it calls
    `limiter.reconcile("google", input + cacheRead + cacheWrite)` so the token
    budget tracks real usage.
13. **Compaction.** On `session_compact`, it marks the cache cold, so the next
    estimate uses a cold-cache assumption.
14. **Receipt.** `/route-receipt` and `session_shutdown` report model mix,
    switches, cost, input, cache read/write, output, and cache-hit rate.

### 2.3 Two modes

| Mode | Trigger | Behaviour |
|---|---|---|
| Routed | No `ROUTE_DISABLED` | Engine + policy choose per call. |
| Pinned | `ROUTE_DISABLED=1`, optional `ROUTE_PIN_MODEL` | One physical model every call, effort `medium`, same limiter for Gemini. Used for configs A and B. |

Pinned mode exists so the baselines use the same plugin, limiter, accounting,
trace format, and receipt as the routed config. Only the model choice differs.

### 2.4 A worked trace (from the Best run)

The Best run on `nesquena__hermes-webui-330_interface` produced seven decisions.
All seven looked like this:

```json
{
  "reason": "continuation",
  "engine": "rule",
  "proposed": "google/gemini-3.1-flash-lite",
  "final": "anthropic/claude-sonnet-5-5",
  "effort": "low",
  "appliedRules": ["step_down_not_earned"],
  "changed": false,
  "signals": { "cleanTurns": 0, "turnsElapsed": 1, "failedTests": 0 }
}
```

The engine proposed cheap because the turn looked routine. The policy refused
the step down because `cleanTurns (0) < step_down_clean_turns (2)`. The final
model stayed Sonnet. This is why the "Best" run never switched: a Harbor task has
one user turn, and clean turns are only counted on later user turns.

---

## 3. Code walkthrough

### 3.1 `plugin/router.ts` — the entry point

| Lines | Responsibility |
|---|---|
| 1-23 | Imports and module-level secrets load from `ROUTE_SECRETS_PATH`. Secrets are placed into `process.env` only if not already set. |
| 25-46 | `RouterState` interface: choice, failure counters, cost, cache, mix, last decision. |
| 48-76 | `defaultState()` and `splitModel()` helper. |
| 83-90 | `estimatePromptTokens()`: `JSON.stringify(messages).length / 4 + 256`, minimum 1000. Used only for the Gemini token budget. |
| 93-125 | Reads env, loads policy, creates engine, creates limiter, sets up trace writer. |
| 127-135 | `session_start`: logs engine, policy path, key presence, limiter limits. |
| 137-151 | `tool_call`: increments `repeatedEdits` for `edit`/`write`; regex-detects `payments/` or `auth/` in the tool input and sets `sensitivePathsTouched`. |
| 153-173 | `message_end`: accumulates actual tokens and cost; reconciles the Gemini token budget. |
| 175-178 | `session_compact`: marks the cache cold. |
| 180-353 | Virtual model registration and `route()` implementation. |
| 355-410 | Commands: `/route`, `/route-disable`, `/route-enable`, `/route-receipt`. |
| 412-418 | `session_shutdown`: prints the receipt. |

Important details:

- `route()` rehydrates `state` from `request.state`, so state survives to the
  next call. It returns the updated state.
- Pinned mode records `engine: "pinned"`, `changed: false`, and the pinned model.
- Only routed mode computes engine output, policy rules, history guard, and
  estimates.
- The trace is append-only JSONL. The directory is created on first write.
- The resettable counters and the cumulative counters are deliberately
  different: `repeatedEdits` and `sensitivePathsTouched` reset each user turn,
  while `failedCommands`, `failedTests`, cost, and token totals accumulate for
  the task.

### 3.2 `src/policy/` — loading and enforcing policy

- `types.ts`: policy shape, `PriceRow`, `PolicyInput`, `PolicyResult`,
  `PolicyConfigError`.
- `loader.ts:50-193`: `validatePolicy()` checks types and invariants:
  required fields, strong ≠ cheap, non-negative prices, `p50 <= p95`, transition
  arrays are string arrays. `loadPolicy():195` reads YAML and calls it.
- `evaluator.ts:38-105`: `evaluatePolicy()`. The order matters:
  1. `model_not_allowed` → keep current.
  2. `cost_ceiling` → cheap, unless a sensitive path or earned step-up applies.
  3. `sensitive_path_floor` → strong, overrides the ceiling.
  4. `step_up` → strong on `sameRegionEdits >= 3`.
  5. `step_down_not_earned` → cheap is refused until clean turns are enough,
     unless the ceiling caused the pin.
  6. `transition_not_allowed` → keep current if the provider transition is
     illegal for this reason.
- `history.ts:50-83`: `historyCompatibleWithTarget()`. It only constrains
  Gemini. It finds the latest assistant message; if any content block has
  `type === "toolCall"` and no non-empty `thoughtSignature`, the switch is
  blocked. Older foreign tool turns are allowed.

### 3.3 `src/engines/` — the decision layer

- `types.ts`: `Signals`, `Recommendation`, `DecisionEngine`, `Effort`.
- `rule-based.ts`: deterministic. Any of failed commands, failed tests, repeated
  edits ≥ 3, lack of progress, complexity ≥ 0.7, or sensitive paths → strong.
  Effort is high on command/test failures, medium otherwise when strong, low when
  routine. Confidence is a fixed 0.8 or 0.6.
- `feature-scorer.ts`: weighted linear score with clamped counters and a bias.
  Score ≥ 0.5 → strong; ≥ 0.8 → high effort. Not the default engine.
- `registry.ts`: `createEngine("rule" | "scorer")`; `validateRecommendation()`
  checks model allowlist, effort, reason, signals, and confidence range.

### 3.4 `src/cost/` — pricing the decision

- `estimator.ts:33-100`: `estimateSwitchCost()`.
  - **Stay:** cached tokens at `cache_read`, the rest at `input`, output at
    `output`.
  - **Switch to Anthropic:** the whole prefix is billed as a 5-minute cache
    write (fallback: input × 1.25).
  - **Switch to Gemini:** no write premium; the whole prefix is billed at input
    on a miss.
  - **Cross-provider:** zero cache reuse is appended to the assumption string.
  - Returns `stay`, `switch`, `delta`, `cacheAssumption`, and `cacheWarm`.
- `cache.ts`: `providerOf`, `isWarm`, `markWarm`, `markCold`, `newCacheState`,
  default TTLs.
- `context.ts`: context-preservation assertions and notes about thinking/tool
  format differences. It does not rewrite history.

The decision path calls the estimator with **fixed** values:
`prefixTokens: 8000`, `cachedTokens: 4000`, `outputTokens: 500`
(`plugin/router.ts:263-272`). Those estimates are observability, not control.

### 3.5 `src/rate/limiter.ts` — the protective control

- State is a JSON file with two maps: `requests[key] = timestamp[]` and
  `tokens[key] = {at, tokens}[]`, plus a schema version.
- `acquire(key, estimatedTokens)` serializes calls through an internal promise
  queue, prunes old entries, computes the wait for both limits, sleeps, and
  retries. It never drops a request.
- `reconcile(key, actualTokens)` replaces the last estimate with the larger of
  estimate and actual, so the shared budget tracks reality.
- The per-request cap defaults to 1,048,576 input tokens and throws if a single
  request is too large to send safely.
- `load()` tolerates a missing or corrupt file by starting empty. It also reads
  the legacy version-1 format (provider → timestamp array).
- `save()` writes a temp file then renames it, so a reader never sees a partial
  file.
- Defaults: 12 requests per 60 s, 200,000 input tokens per 60 s.

### 3.6 `src/secrets/loader.ts` — key handling

- `parseSecretsFile()` reads `KEY=VALUE`, ignores comments and blank lines,
  strips matching quotes.
- `loadSecretsFromFile()`:
  - refuses a file whose mode has any group/other bits (`mode & 0o077 !== 0`);
  - only accepts `ANTHROPIC_API_KEY` and `GEMINI_API_KEY`;
  - does not overwrite keys already present in the environment;
  - never logs values.

### 3.7 `routed_pi.py` — Harbor integration

- Constants define container paths: `/tmp/copperline`, policy, trace, rate
  state, secrets.
- `plugin_env()` builds the non-secret environment: policy/trace/rate-state/
  secrets paths plus forwarded `ROUTE_*` values and defaults.
- `secrets_file_content()` writes only the two provider keys, only if present.
- `RoutedPi.install()` retries `NetworkConnectionError` up to 3 times and saves
  a container snapshot on failure.
- `RoutedPi.run()` performs upload, path patch, stale-trace deletion, rate-state
  copy, extension symlinks, secrets upload, scoped env, `Pi.run`, then trace and
  rate-state download.

### 3.8 Benchmark harness

- `harness/benchmark/config.yaml`: 5 tasks × 3 configurations = 15 planned runs.
  A pins Sonnet, B pins Gemini, Best routes. `rate_limit` is 12 rpm and 200,000
  input tokens/min.
- `harness/benchmark/run_config.sh`: one trial at a time. It refuses a held-out
  task unless `COPPERLINE_ALLOW_HELDOUT=1`. It loads `.env`, exports router
  settings, selects the pinned model or routed mode, and invokes Harbor.
- `harness/benchmark/preflight.py`: no-cost readiness check. It verifies the
  model choices, asymmetric transitions, five held-out IDs, harness wiring,
  credentials by presence, rate limits, the 5×3 matrix, and that thresholds are
  still marked PROPOSED.

### 3.9 Tests

- `tests/adaptive.test.ts`: policy/engine integration (step-up, step-down,
  floors, ceiling, asymmetry).
- `tests/mock-provider.test.ts`: an in-process fake provider layer. It disables
  `fetch`, simulates usage and cost from the policy rows, drives `route()`, and
  asserts traces, receipts, history guard, rate limiting, pinned mode, and error
  paths. This is the broadest integration suite.
- `tests/plugin.test.ts`: virtual model registration, routing, pinned mode,
  missing model.
- Unit suites: `src/policy/*.test.ts`, `src/engines/engines.test.ts`,
  `src/cost/cost.test.ts`, `src/rate/limiter.test.ts`,
  `src/secrets/loader.test.ts`.
- `tests/test_routed_pi_env.py`: env/secrets helpers, no secrets in env or
  commands, defaults, path resolution.

---

## 4. Technical decisions

### 4.1 Rule-based routing instead of an LLM judge

**Decision:** default `engine: rule`.

**Why:**
- Deterministic and auditable: the same signals produce the same recommendation,
  which makes tests and traces meaningful.
- No extra model call: an LLM judge would add latency and cost to the very thing
  meant to save cost.
- Easy to explain to a reviewer: every branch has a named reason.
- The scorer exists as an alternative (`engine: scorer`) with the same interface,
  so the architecture supports swapping.

**Trade-off:** the rules are hand-set and may be wrong. The scorer is not
validated either. The honest position is that neither has been shown to improve
task success; they are decision mechanisms, not proven policies.

### 4.2 "Engine advises, policy decides"

**Decision:** two layers with different authority.

- The engine proposes based on behavioural signals.
- The policy can override or veto: allowlist, cost ceiling, sensitive floor,
  step-up, step-down gating, provider transition legality.

**Why:** safety and cost rules should not depend on the engine being sane. Even a
buggy or experimental engine cannot emit an unknown model, violate a floor, or
cross providers mid-turn. The tests include "policy rejects otherwise valid
engine recommendation on sensitive path" to enforce this separation.

### 4.3 Claude as strong, Gemini Flash-Lite as cheap

**Decision:** `anthropic/claude-sonnet-5-5` and
`google/gemini-3.1-flash-lite`, with prices from
`docs/PI_API_1.8.0.md` §8-9.

**Why:**
- Price ratios clear the project's ≥3× requirement: input 8.0×, output 6.67×,
  cached read 3.33×.
- Flash-Lite was chosen over `gemini-3-flash-preview` because the latter's
  cached-read ratio is only 2.0×, which fails the requirement. If savings come
  mostly from reused prefixes, cached read is the dimension that matters.
- Both are first-class in Pi 1.8.0 and have documented API-key support.

### 4.4 Per-call switching via a virtual model, not `setModel`

**Decision:** register `routed/auto` and implement `route()`.

**Why:**
- Pi calls `route()` before every request and passes a `reason`, the previous
  model, messages, and session state. That is exactly per-call control.
- The mock test proved a model change made mid-run reaches the wire, including
  across providers (`harness/mock/OBSERVED-2026-12-11.txt`).
- Pi persists the dispatched physical model on each assistant message, so the
  receipt can be built from what actually ran rather than from the router's
  intention.

### 4.5 Asymmetric provider transition table

**Decision:** `Gemini → Claude` is legal on any reason; `Claude → Gemini` is
legal only on `reason: "user"`.

**Why (measured, not assumed):** In real-provider tests, a mid-turn Claude →
Gemini switch returned HTTP 400 `INVALID_ARGUMENT`: Gemini requires a
`thoughtSignature` on every `functionCall` part, and Claude's tool calls have
none. The error occurred when the latest model turn was the unsigned foreign
call. Older unsigned turns were accepted. Gemini → Claude worked mid-turn. At a
turn boundary, Claude → Gemini worked.

**Trade-off:** a mid-turn step down to Gemini is impossible by design. If in-turn
savings are wanted, the cheap tier would have to be a Claude model (for example
Haiku 5.5), which was not implemented and is a product decision.

### 4.6 History guard instead of editing history

**Decision:** if the target is Gemini and the latest assistant turn has unsigned
tool calls, keep the current model.

**Why:**
- Editing or dropping history risks losing context and tool results.
- The provider error is made impossible by construction, not caught and retried.
- The check is narrow, matching the measured rule: only the latest assistant
  turn matters, and empty history is allowed.

**Gap:** the guard is unit and mock tested, but after the fix no real mid-turn
switch was re-run against the provider. Do not claim it is real-provider verified.

### 4.7 Per-provider price rows, not one multiplier

**Decision:** price from `policy.prices[model]` with fields `input`,
`cache_write_5m`, `cache_write_1h`, `cache_read`, `output`.

**Why:**
- Anthropic charges a 1.25× write premium for a 5-minute cache and 0.05× for a
  read on Sonnet 5.5.
- Gemini implicit caching has no write premium; a miss bills at full input.
- A single global 1.25× constant would over-charge every Gemini switch.

### 4.8 "A switch is a cache write" — but not on Gemini

- On Anthropic, switching to a new model/effort cannot reuse the old prefix, so
  the estimator prices the whole prefix as a write.
- On Gemini, there is no write premium, so the estimator prices the prefix at
  full input on a miss.
- Cross-provider, zero cache reuse is assumed because neither provider can read
  the other's cache.

**Evidence for the read/write split:** a real Claude continuation in the
real-provider test reported `cacheRead=1310, cacheWrite=1132`, and the read came
from an earlier Claude prefix, never from Gemini.

### 4.9 Rate limiting: delay, never drop

**Decision:** a sliding-window limiter for Gemini only, with a request limit and
an input-token limit, shared across runs through a JSON file.

**Why:**
- The free tier is 15 requests/min and 250,000 input tokens/min. A real run hit
  HTTP 429 after 15 calls; another hit the token quota.
- Dropping or rerouting a call would corrupt the agent's tool loop. Waiting is
  the only safe response.
- The token limit matters more than the request limit for coding: a few large
  prompts exhaust the minute budget.
- The state is shared because consecutive Harbor runs are separate containers;
  without it, each run would start with a fresh window and could exceed the
  provider's real quota.

**Trade-off:** B2 took 18m23s because 40 of 67 calls waited. Cheap per token can
still be expensive in wall-clock time.

### 4.10 Pinned mode for A and B

**Decision:** run A and B through the same plugin with routing disabled.

**Why:** if A and B used a bare Pi agent, they would bypass the limiter and use a
different accounting path. Pinned mode keeps the rate limit, usage accounting,
trace format, and receipt identical; only the model differs.

**Caveat:** pinned mode always uses `medium` thinking level, while routed mode
uses the engine's effort (often `low`). So A/B vs Best also differ in effort,
not only in model. That is a real confound in the current benchmark.

### 4.11 Secrets as a 0600 file

**Decision:** `routed_pi.py` writes a temp file with only the two provider keys,
chmods it 0600, uploads it, and the plugin loads it at import.

**Why:**
- Keys in `--ae` or command lines appear in process listings and job configs.
- The plugin refuses a non-0600 file.
- The loader does not overwrite keys already in the environment.

**Evidence:** the Python tests assert no secret value appears in the plugin env
or commands; Harbor logs show `SECRETS_FILE_PRESENT` and mode-0600 checks.

### 4.12 JSONL traces

**Decision:** append one JSON object per routing decision.

**Why:** append-only, easy to inspect, no database, survives crashes, and works
from inside a container. The trace records the engine output, policy rules,
history check, rate wait, estimates, and full signals, so a reviewer can
reconstruct why a decision happened.

### 4.13 Proposed thresholds

The ceiling ($2.00), step-down (2 clean turns), step-up (3 same-region edits),
and latency gate (p50 12 s, p95 35 s) are **PROPOSED**, not agreed or calibrated.
The repo marks them that way in `POLICY.md`, `DESIGN.md`, and the YAML. The
$2.00 ceiling is about 38× the measured tuning task cost, so it would not have
fired on that task. The latency gate is not implemented at all.

### 4.14 What was deliberately not done

- No LLM judge; no training; no learned classifier.
- No in-turn Claude Haiku tier for cheap mid-turn switching.
- No proxy or gateway; routing happens inside Pi.
- No database; state is JSON-serializable session state plus a JSONL trace.
- No claim of savings or quality improvement without a completed benchmark.

---

## 5. Benchmarking: A, B, Best

### 5.1 The three configurations

| Config | Meaning | How it runs |
|---|---|---|
| **A — pinned strong** | Always Claude Sonnet 5.5 | `ROUTE_DISABLED=1`, `ROUTE_PIN_MODEL=anthropic/claude-sonnet-5-5` |
| **B — pinned cheap** | Always Gemini 3.1 Flash-Lite | `ROUTE_DISABLED=1`, `ROUTE_PIN_MODEL=google/gemini-3.1-flash-lite` |
| **Best — routed** | Plugin chooses per call | Routing enabled; policy in `policy/route-policy.yaml` |

All three use `RoutedPi`, Pi 1.8.0, Harbor 0.28.0, and the same task. A and B are
not bare Pi agents; they use the plugin in pinned mode.

### 5.2 The five held-out tasks

From `HELDOUT.md`, exactly as written in the Week 1 announcement:

1. `nesquena__hermes-webui-330_interface`
2. `pyinfra-dev__pyinfra-1679_interface`
3. `copier-org__copier-2646`
4. `olofk__fusesoc-776_interface`
5. `sigma67__ytmusicapi-909_interface`

The tuning task `swe-rebench/a2aproject__a2a-python-472` is **not** held out.
Held-out runs require `COPPERLINE_ALLOW_HELDOUT=1`.

### 5.3 How a run is supposed to work

```bash
python3 harness/benchmark/preflight.py          # no API calls
COPPERLINE_ALLOW_HELDOUT=1 ./harness/benchmark/run_config.sh \
  Best nesquena__hermes-webui-330_interface jobs/official/.../Best
```

Repeat for A, B, Best on all five tasks. Run one trial at a time because the
shared rate-limit state is not concurrency-safe. Planned matrix: 5 × 3 = 15
runs.

### 5.4 Actual results available in the repo

Only **task 1** (`nesquena__hermes-webui-330_interface`) has runs. `RESULTS.md`
still says "Not yet run", so it is stale. All results below are from
`jobs/official/nesquena__hermes-webui-330_interface/`.

| Run | Model calls | Prompt tokens (Harbor) | Cache read | Cache write | Output | Cost (USD) | Reward | Verifier outcome |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| A (17:50) | 6 | 66,008 | 48,704 | 17,290 | 1,773 | 0.0658534 | 0.0 | 3 fail_to_pass failed, 5 tests passed |
| B attempt 1 (18:05) | 0 | — | — | — | — | — | error | `NonZeroAgentExitCodeError` during `npm install`; no agent run |
| B attempt 2 (18:10) | 11 | 245,426 | 188,209 | 0 | 3,321 | 0.023990975 | 0.0 | 4 fail_to_pass failed; ended on HTTP 429 (input-token quota) |
| B rerun "B2" (19:11) | 67 | 1,609,678 | 1,305,625 | 0 | 8,311 | 0.121120375 | 0.0 | 4 fail_to_pass failed **and 1 pass_to_pass failed**; completed, 18m23s |
| Best (18:17) | 7 | 82,397 | 64,991 | 17,390 | 1,929 | 0.0692961 | 0.0 | 3 fail_to_pass failed, 5 passed; **0 switches** |

Notes on the table:

- "Prompt tokens (Harbor)" is Harbor's `n_input_tokens`, which equals uncached +
  cache read + cache write. Do not confuse it with the receipt's `input` field,
  which is uncached input only.
- A's receipt: `input=14, cacheRead=48,704, cacheWrite=17,290, output=1,773,
  cost=0.0658534`. Those numbers reproduce the cost exactly from the price rows:
  `14×2 + 48,704×0.10 + 17,290×2.50 + 1,773×10` per million.
- Best's receipt: `input=16, cacheRead=64,991, cacheWrite=17,390, output=1,929,
  cost=0.0692961`.
- B's receipt: `input=57,217, cacheRead=188,209, cacheWrite=0, output=3,321,
  cost=0.023990975`.
- B2's receipt: `input=304,053, cacheRead=1,305,625, cacheWrite=0, output=8,311,
  cost=0.121120375`.
- A, B, Best were run before the current token-budget/secrets changes. B2 was run
  after. So the harness versions are not identical, which weakens direct
  comparison.

### 5.5 What the results actually show

1. **The routing path runs under Harbor.** The Best trace contains seven real
   routing decisions; the provider answered; usage and cost were recorded. The
   router receipt matches Harbor's cost to six decimals.
2. **The rate limiter can keep Gemini under quota.** B2 recorded 40 waits across
   67 calls, had no provider `stopReason: "error"`, and completed. B's earlier
   run ended on a 429 after 11 calls.
3. **The routed config did not save money on this task.** Best stayed on Sonnet
   for all seven calls because the step-down was never earned. It cost $0.0693,
   close to A's $0.0659, not close to B's $0.0240.
4. **The cheap model can be more expensive per task.** B2 used 67 calls and cost
   $0.1211, about 1.8× A, while also regressing a previously passing test. Cheap
   per token is not the same as cheap per task.
5. **No configuration solved the task.** All reward 0. The two Claude configs
   failed the same three `fail_to_pass` tests. B failed four. B2 failed four and
   also broke `test_skip_env_unset_leaves_default_false`.
6. **A and Best stopped early.** Their transcripts show the agent saying it
   could not run tests because `pytest` was not installed in the task image, then
   ending. That is a task-environment problem, not a router result.

### 5.6 Benchmark limitations (say these out loud)

- **One of five held-out tasks.** The 15-run matrix is not complete.
- **One trial per configuration.** No pass@k, no variance, no confidence.
- **Task outcome, not routing quality.** Every run scored 0; a cost difference
  between two failed runs is not a quality win.
- **Best never switched.** The step-down requires clean turns on later user
  turns, and the task has one user turn. The traced rule is
  `step_down_not_earned` on all seven calls.
- **Effort confound.** Pinned A/B use `medium`; Best uses `low` when routine.
- **Harness version confound.** A/B/Best predate the token limiter and secrets
  file; B2 postdates them.
- **B is not a clean completed baseline.** Its first attempt failed setup; its
  second ended on 429; B2 completed but regressed a pass-to-pass test.
- **No p50/p95 comparison.** The only latency data is the tuning run: p50 4.57 s,
  max 8.28 s over 5 calls. B2's 18-minute wall clock includes intentional waits.
- **Free-tier pricing.** Gemini costs are priced usage, not a paid charge. The
  key is on the free tier.
- **Preflight blind spot.** `preflight.py` checks `runs/` for held-out
  directories, but the actual runs are in `jobs/official/`, so its "No held-out
  result directories yet" check can pass while held-out runs exist.
- **RESULTS/CLAIMS/MEMO are stale.** They still describe the pre-benchmark state.

### 5.7 What a fair follow-up benchmark would do

1. Run all 5 tasks × 3 configs, one trial at a time, with the same harness
   commit and the same task environment.
2. Record p50/p95 latency from the trace timestamps, not just cost.
3. Fix the clean-turn semantics or explicitly define a "turn" for single-user
   Harbor tasks, then verify that Best can switch at a legal boundary.
4. Separate model choice from effort: either pin effort in all three configs or
   report effort as a variable.
5. Report cost per **solved** task, not only cost per attempt.
6. Keep the 429 artifacts and the B2 regression in the report; they are the
   strongest evidence for the limiter and the "cheap can be expensive" lesson.

---

## 6. Challenges and debugging

Each item follows: problem → symptom → root cause → fix → evidence → lesson.

### 6.1 Does a mid-run model change actually take effect?

- **Symptom:** the design assumed per-call routing, but nobody had proved Pi
  dispatches a changed model.
- **Method:** a local OpenAI-compatible mock logged the `model` field of every
  request. An extension registered two providers and a virtual model that changed
  model after the first request.
- **Result:** same-provider and cross-provider changes both reached the wire on
  the next request, with no retry or extra request.
- **Evidence:** `harness/mock/OBSERVED-2026-12-11.txt`.
- **Lesson:** prove the mechanism before building policy on it. The mock also
  showed Pi persists the dispatched model, which makes an honest receipt
  possible.

### 6.2 Claude → Gemini mid-turn HTTP 400

- **Symptom:** a real mid-turn switch returned `400 INVALID_ARGUMENT`, twice.
- **Root cause:** Gemini 3 requires a `thoughtSignature` on `functionCall` parts.
  Claude's tool calls have none, because only Gemini produces them. Gemini
  rejected a request whose **latest** assistant turn was the unsigned call.
  Older unsigned turns were accepted.
- **Fix:** make the transition table asymmetric (`Claude → Gemini` only on
  `reason: "user"`) and add a history guard that keeps the current model if the
  latest assistant turn has unsigned tool calls.
- **Evidence:** `harness/real-provider/OBSERVED-2026-12-11.md`; guard in
  `src/policy/history.ts`; tests in `tests/mock-provider.test.ts`.
- **Lesson:** a provider constraint belongs in the decision layer as a hard rule,
  not in a `try/catch` and retry. A retry would waste a call and still fail.

### 6.3 Harbor had no extension flag

- **Symptom:** Harbor 0.28.0's Pi adapter does not pass `--extension`, and
  `PiOptions` is `extra="forbid"`, so `--ak` could not carry a plugin path.
- **Fix:** subclass `harbor.agents.installed.pi.Pi` in `routed_pi.py`, upload the
  repo, and symlink the plugin into Pi's auto-loaded extension directories.
- **Evidence:** `DESIGN.md` §3; `harness/harbor-injection/OBSERVED-2026-12-12-smoke.txt`.
- **Lesson:** when a framework has no supported hook, use the smallest supported
  extension point (a custom agent class), not a patched vendor package.

### 6.4 Missing `yaml` module inside the container

- **Symptom:** plugin load failed with `Cannot find module 'yaml'`.
- **Root cause:** the upload excluded `node_modules`, and the policy loader
  imports `yaml` at load time.
- **Fix:** keep `node_modules` in the upload; exclude only secrets, git, jobs,
  runs, traces, caches, and venvs.
- **Evidence:** `jobs/smoke-routed/2026-12-12__14-59-33` and the failure note in
  `harness/harbor-injection/OBSERVED-2026-12-12-smoke.txt`.
- **Lesson:** a "clean" upload can break runtime dependencies. Test the container
  path, not just the host path.

### 6.5 Empty credentials inside the container

- **Symptom:** `Virtual model routed/auto routed to ..., which has no credentials`.
- **Root cause:** `--ae` values expanded in the caller's shell before `.env` was
  sourced, so the job config stored empty strings.
- **Fix:** source `.env` first; later, upload keys as a 0600 file and load them in
  the extension.
- **Evidence:** `DESIGN.md` §3; `src/secrets/loader.ts`; Python tests.
- **Lesson:** environment plumbing is part of the system. A correct router with
  no key looks like a router bug.

### 6.6 Stale trace lines

- **Symptom:** a trial's downloaded trace contained lines from an earlier local
  run.
- **Root cause:** the uploaded repo already contained `traces/decisions.jsonl`.
- **Fix:** exclude `traces` from the upload and delete the container trace before
  the agent starts.
- **Evidence:** `jobs/official/.../Best/.../agent/decisions.jsonl` vs the fix in
  `routed_pi.py:214-221`; `KNOWN_GAPS.md`.
- **Lesson:** append-only logs need run-scoped isolation. A trace with foreign
  lines is worse than no trace.

### 6.7 Setup failures: Node/npm downloads

- **Symptom:** two smoke runs failed before the agent started; one
  `AgentSetupTimeoutError`, one `NetworkConnectionError` during nvm/npm install.
  A later B attempt failed inside `npm install` with
  `NonZeroAgentExitCodeError`.
- **Root cause:** flaky network and package registry downloads inside the task
  container.
- **Fix:** retry `NetworkConnectionError` up to 3 times, 20 s apart; increase
  agent setup timeout (`--agent-setup-timeout-multiplier 4`); save a container
  snapshot with npm logs on failure.
- **Gap:** the retry only catches `NetworkConnectionError`. The B first attempt
  was classified `NonZeroAgentExitCodeError`, so it was not retried; it was rerun
  manually.
- **Evidence:** `routed_pi.py:138-176`; `B/2026-12-12__18-05-03/.../exception.txt`.
- **Lesson:** retry only what you can classify, and preserve logs before the
  container disappears.

### 6.8 Gemini 429: first requests, then tokens

- **Symptom:** after 15 successful calls, call 16 returned HTTP 429 on
  `generate_content_free_tier_requests`, limit 15/min.
- **Second symptom:** another run returned 429 on
  `generate_content_free_tier_input_token_count`, limit 250,000/min.
- **Fix:** add a sliding-window limiter with both a request limit (12/min) and a
  token limit (200,000/min), shared across runs via a JSON file. On a call, it
  waits; it does not drop or reroute.
- **Evidence:** `harness/harbor-injection/OBSERVED-2026-12-12-429.txt`;
  `src/rate/limiter.ts`; B2 trace with 40 waits and no provider error.
- **Lesson:** request-count limits are not enough for LLM workloads. Input tokens
  are the binding constraint, and a cheap model can generate many large calls.

### 6.9 The routed run never switched

- **Symptom:** all seven Best decisions were `step_down_not_earned`; the model
  mix was Sonnet only, zero switches.
- **Root cause:** `cleanTurns` is incremented only on `reason: "user"`. A Harbor
  task is one user instruction followed by continuations, so `cleanTurns` stayed
  0 and the step-down threshold of 2 was never met.
- **Fix:** none yet. This is a design/benchmark mismatch, not a crash.
- **Evidence:** `jobs/official/.../Best/.../agent/decisions.jsonl`.
- **Lesson:** "turn" must be defined for the workload. A threshold that works in
  a chat session may be unreachable in a single-instruction agent task.

### 6.10 The cheap rerun regressed a passing test

- **Symptom:** B2 completed 67 calls but failed
  `test_skip_env_unset_leaves_default_false`, a test that passed in A, B, and
  Best. The verifier reported 4 fail_to_pass failures and 1 pass_to_pass
  failure.
- **Root cause:** the agent changed onboarding to auto-complete and call
  `save_settings`; in the test environment `/root/.hermes/webui/settings.json`
  did not exist, so several tests raised `FileNotFoundError`.
- **Evidence:** B2 `verifier/test-stdout.txt`.
- **Lesson:** a model that keeps working can do more damage. Cheap per token is
  not cheap per outcome; pass-to-pass regressions are a serious signal.

### 6.11 Rate-state copy failures

- **Symptom:** `routed_pi` logs "rate state download failed: Could not find the
  file .../gemini.json" for A, B, and Best.
- **Root cause:** the container did not have the state file at download time
  (the older harness path/env did not create it as expected).
- **Fix:** centralize container paths, create the directory, upload if present,
  and log successful saves. B2 logs `rate state saved`.
- **Evidence:** `A-run.log`, `B-run2.log`, `Best-run.log`, `B2-run.log`.
- **Lesson:** a failed cleanup/download should not fail the trial, but it must be
  logged, because it means the shared window may not have been preserved.

### 6.12 Estimate vs actual cost

- **Symptom:** the trace's `estimatedStayCost` / `estimatedSwitchCost` use fixed
  8,000 / 4,000 / 500 token assumptions, not the real prompt.
- **Root cause:** the estimator was built for the pricing model and wired as
  observability; it was not fed the real prompt size.
- **Fix:** none yet. The receipt's **actual** cost is correct and matches the
  provider's usage; the estimates are illustrative.
- **Evidence:** `plugin/router.ts:263-272`; receipt vs Harbor agreement in
  `harness/harbor-injection/OBSERVED-2026-12-12-smoke.txt` and the A run.
- **Lesson:** label an estimate as an estimate. Do not present a fixed-prefix
  estimate as the run's real cost.

### 6.13 A small Gemini price discrepancy

The policy row prices Gemini cached input at `$0.03/M`. In the B run's
per-message cost objects, the cache-read price implied by Pi is `$0.025/M`
(e.g. 38,948 cached tokens cost `$0.0009737`). The receipt uses Pi's cost, not
the policy row, so the receipt and Harbor agree, but the trace's Gemini estimate
uses the policy row. This is a minor accounting nuance worth knowing, not a
correctness failure in the receipt.

---

## 7. Technical concepts in simple language

**Token.** A chunk of text, roughly ¾ of a word. Models and prices are measured
in tokens; 1M tokens is written MTok.

**Context window.** The maximum number of tokens the model can see at once. When
it fills, Pi compacts older messages into a summary.

**Prompt cache.** The provider stores a processed prefix so the next request can
reuse it. A **cache read** (hit) is cheap. A **cache write** (miss or new prefix)
costs more because the provider processes and stores the prefix. On Anthropic a
5-minute write is 1.25× input and a read is 0.05× input on Sonnet 5.5. Gemini
implicit caching has no write premium; a miss bills at full input.

**Cache TTL.** How long the cache is kept. Anthropic defaults to 5 minutes
(refreshed on use); Gemini is best-effort, up to 24 hours. "Cold" means the
prefix is no longer reusable.

**Model routing.** Choosing which model handles a request. **Harness routing**
means doing it inside the agent, before the request leaves the process, rather
than at a proxy or gateway.

**Reasoning effort / thinking level.** A budget for how much internal reasoning
the model does. Pi levels are `off`, `minimal`, `low`, `medium`, `high`, `xhigh`,
`max`. Pi clamps a requested level to the physical model's supported levels, so
the router's level is a request, not a guarantee.

**Virtual model.** A Pi model whose `route()` returns a physical model and a
thinking level. It lets one logical model name (`routed/auto`) dispatch to
different real models per call.

**Decision engine.** Code that proposes a model/effort from signals. Here, a
rule engine or a weighted scorer. It has no authority to bypass policy.

**Policy.** Hard constraints: allowed models, cost ceiling, sensitive-path floor,
step-up/down rules, and legal provider transitions. "Engine advises, policy
decides."

**Floor.** A minimum model tier. Here, touching `payments/` or `auth/` forces the
strong model, regardless of ticket text or cost.

**Ceiling.** A cost limit. Crossing it pins the cheap model for the rest of the
task; it does not abort the task. It cannot prevent the call that crossed it,
because cost is known only after the call.

**Transition table.** A direction-aware allowlist of model changes by request
reason. It encodes a provider constraint, not a preference.

**Sliding window.** A rate-limit algorithm that keeps timestamps from the last N
milliseconds and waits until an old one falls out. It is more accurate than a
fixed bucket at window boundaries.

**Token budget.** A second limit counting input tokens per window, because
providers charge by tokens as well as requests.

**429 / RESOURCE_EXHAUSTED.** The provider's "too many requests or tokens" error.
The correct client behaviour is to wait and retry, not to drop work.

**Atomic write.** Write to a temp file, then rename. Readers see either the old
file or the new file, never a half-written one.

**JSONL.** One JSON object per line. Easy to append and stream; used for routing
traces.

**Symlink.** A filesystem alias. `routed_pi.py` symlinks the uploaded plugin into
Pi's extension directory so Pi auto-loads it.

**Subclass.** A Python class that extends Harbor's `Pi` agent. `RoutedPi` adds
upload, secrets, trace, and rate-state handling around `super().run()`.

**Harbor task / trial / verifier.** A task is a repo plus tests. A trial is one
agent run in a container. The verifier runs the tests and produces a reward plus
a `fail_to_pass` / `pass_to_pass` report.

**Reward.** The task's score. Here, 0.0 means the task was not resolved.

**fail_to_pass / pass_to_pass.** Tests that should go from failing to passing,
and tests that should remain passing. A pass_to_pass failure is a regression.

**SWE-rebench.** A benchmark of real software-engineering tasks with a test-based
verifier.

**Brier score.** A scoring rule for probabilistic forecasts. It is mentioned in
the old `PREDICTIONS.md` phase of the repo but is not part of the current router
benchmark.

---

## 8. Interview questions

The answers are written to be spoken in 20-60 seconds. The follow-up is the
question I would expect next, with the key point to hit.

### Project and architecture

**Q1. What does this project do?**
A: It is a routing plugin for the Pi coding agent. Before every LLM call it
chooses a physical model and thinking level, enforces a policy, checks provider
compatibility, prices the switch, and records the decision. The goal is to spend
strong-model money only where it helps, then prove the effect on held-out
SWE-rebench tasks.
*Follow-up: Did it prove savings?* No. One held-out task was attempted, all
configs scored 0, and the routed config never switched. The mechanism is proven;
the economic result is not.

**Q2. What did you personally build?**
A: The TypeScript Pi extension, the policy/engine/cost/rate/secrets modules, the
Harbor Python subclass, the benchmark scripts, and the test suites. I also ran the
mock, real-provider, and Harbor experiments and wrote the evidence notes.
*Follow-up: What was hardest?* The cross-provider constraint: a real mid-turn
Claude-to-Gemini switch failed with a Gemini `thought_signature` error, which
changed the design from a symmetric router to an asymmetric one.

**Q3. Walk me through one request.**
A: Pi calls `route()`. We merge session state, update turn counters, build
signals, and ask the engine for a proposal. Then we estimate stay vs switch cost,
apply the policy rules, run the Gemini history guard, resolve the physical model,
wait on the rate limiter if it is Gemini, and return the model and effort. After
the provider responds, `message_end` adds usage and cost, and the decision is in
the JSONL trace.
*Follow-up: Where can it fail?* Missing model throws before dispatch; illegal
transitions are blocked; provider errors surface and are not billed; a 429 is
prevented by waiting, not by retrying blindly.

**Q4. Why build inside Pi instead of a proxy?**
A: Pi exposes `route()` before every request with the reason, previous model,
messages, and session state. That is exactly the decision point, and it avoids a
network hop and a second service. A proxy would have to parse provider payloads
and would not have the agent's session state.
*Follow-up: What do you lose?* A proxy could serve many agents and languages; the
plugin only helps Pi. For this benchmark, Pi is the target.

**Q5. What is a virtual model and why use one?**
A: It is a Pi model whose `route()` returns a real model and effort. It lets the
harness request one stable name (`routed/auto`) while the router dispatches to
Sonnet or Gemini per call. It also keeps A/B/Best on the same agent invocation.
*Follow-up: Does the switch actually reach the provider?* Yes. The mock test
logged the changed model on the next HTTP request, including a different
provider path.

**Q6. How does Harbor fit in?**
A: Harbor builds the task container, installs Pi, runs the agent, runs the
verifier, and records tokens, cost, and reward. I subclassed its `Pi` agent so I
could inject the plugin and secrets without a supported extension flag.
*Follow-up: Why a subclass?* Harbor's Pi options forbid extra args, so a custom
agent class (`-a routed_pi:RoutedPi`) is the supported escape hatch.

**Q7. What state do you keep?**
A: Session state includes the current provider/id, failure counters, repeated
edits, cost, tokens, clean turns, cache-cold flag, switch count, and model mix.
It is JSON-serializable and returned from `route()` so Pi persists it across
calls. Resettable signals reset per user turn; cumulative cost and totals do not.
*Follow-up: What is missing?* A real complexity estimate and true same-region
edit tracking; `complexity` is fixed at 0.5 and `repeatedEdits` counts all edits.

**Q8. What is the biggest architectural risk?**
A: The benchmark is incomplete, and the routed config could not switch on a
single-user-turn task. Also, the decision signals are simple counters. The
architecture is sound, but the policy is not yet calibrated or proven.
*Follow-up: How would you de-risk it?* Run the full matrix on a fixed harness
commit, fix turn semantics, and report cost per solved task with latency.

### Policy and routing

**Q9. Why separate the engine from the policy?**
A: The engine is a heuristic; the policy is a safety and cost boundary. Keeping
them separate means a bad engine cannot violate a floor, use an unknown model, or
make an illegal provider switch. The tests explicitly check that the policy can
override a valid-looking engine recommendation.
*Follow-up: Isn't that over-engineering?* It is a few dozen lines per rule, and it
makes the failure modes auditable. The alternative is scattering guards through
the engine.

**Q10. Why a rule engine rather than an LLM judge?**
A: Determinism, zero extra cost, zero extra latency, and explainability. An LLM
judge would add a model call to save model calls. The scorer exists behind the
same interface if we want a learned or weighted alternative later.
*Follow-up: What is the rule engine's weakness?* Hand-tuned thresholds and no
quality signal. It cannot tell whether the cheap model is actually capable of the
next step; it only reacts to failures and edit counts.

**Q11. How do floors work?**
A: A floor is a minimum tier on sensitive paths. The router watches `tool_call`
events, extracts the tool input, and sets a flag if it sees `payments/` or
`auth/`. The policy then forces the strong model. It is based on files the agent
actually touches, not on the ticket text, so a prompt injection cannot talk the
router below the floor.
*Follow-up: Can it false-positive?* Yes. It is a regex over the tool input, so a
command that merely mentions `payments/` can trigger it. That is conservative:
it may spend more, but it will not under-protect.

**Q12. What happens when the cost ceiling is crossed?**
A: The policy pins the cheap model for the rest of the task, unless a sensitive
path or an earned step-up applies. It does not abort the task. The check uses
cost accumulated from provider usage, so the call that crosses the ceiling still
runs; the next call is pinned.
*Follow-up: Is $2.00 calibrated?* No. It is about 38× the measured tuning task
cost, so it is loose. It is marked PROPOSED.

**Q13. Why is the transition table asymmetric?**
A: Because the providers are asymmetric. A real Claude-to-Gemini mid-turn
continuation failed with a Gemini `thought_signature` error, while
Gemini-to-Claude worked. So `Claude → Gemini` is only allowed on a new user turn;
`Gemini → Claude` is allowed on any reason.
*Follow-up: Why not just retry on Gemini?* A retry would still lack a signature
and would waste a call. The switch must be impossible by construction.

**Q14. How does the history guard work?**
A: For a Gemini target, it looks at the latest assistant message. If any content
block is a `toolCall` without a non-empty `thoughtSignature`, it blocks the
switch and keeps the current model. Empty history and older foreign tool turns
are allowed, because the real provider accepted them.
*Follow-up: Is it tested against the provider?* Not after the fix. It has unit
and mock tests; the real switch attempt happened before the guard existed.

**Q15. What is wrong with `repeatedEdits` as a "same-region" signal?**
A: It counts every `edit` or `write` in the current user turn; it does not track
whether they hit the same file or region. The label says "same region", but the
implementation is a total-edit counter that resets per user turn.
*Follow-up: How would you fix it?* Parse the tool input for a path and a line
range, keep a small map of `(path, region) → count`, and only fire step-up when
one region crosses the threshold.

**Q16. How would you improve routing quality?**
A: First, make the signals real: complexity, region-aware edits, failure decay,
and whether the cheap model is converging. Second, define the objective: cost per
solved task, not cost per token. Third, calibrate thresholds on a development set
and report confidence. Fourth, add a legitimate in-turn cheap tier (Claude Haiku)
because cross-provider mid-turn step-down is illegal.
*Follow-up: Would you learn the policy?* Only after a reliable reward signal and
enough tasks. A learned router on one task would overfit.

### Cost and caching

**Q17. Explain prompt caching.**
A: The provider stores the processed prefix of a prompt. A later request with the
same prefix can read it instead of reprocessing it. Reads are much cheaper than
writes. Anthropic on Sonnet 5.5: `$2.50/M` for a 5-minute write, `$0.10/M` for a
read, versus `$2.00/M` uncached input. Gemini implicit caching has no write fee;
a miss is full input, a hit is about `$0.03/M` cached input (Pi's cost objects
imply `$0.025/M` in the B run).
*Follow-up: Why does a switch hurt?* The new model cannot read the old model's
prefix, so the next call pays a fresh write or full input.

**Q18. Why is a model switch a cache write?**
A: A cache key is tied to the processed prefix, and changing the model or effort
changes the processing context, so the old cache entry is not reusable. On
Anthropic the estimator charges the whole prefix at the 5-minute write rate; on
Gemini it charges full input because there is no write premium. Cross-provider,
it assumes zero reuse.
*Follow-up: Is that always true?* The measured Claude usage showed a real
read/write split, and cross-provider reuse is impossible. The exact behavior for
every model/effort pair is not exhaustively tested.

**Q19. How do you estimate stay vs switch cost?**
A: For stay: cached tokens at `cache_read`, the rest at `input`, plus output. For
switch: the whole prefix at the target provider's write/input rate, plus output.
The difference is `delta`. The trace records both, the assumption string, and
whether the cache was warm.
*Follow-up: Does the estimate drive the decision?* No. It is observability. The
decision uses policy and signals; the estimate is a fixed 8k/4k/500-token
scenario, not the real prompt.

**Q20. Why per-provider price rows?**
A: Because a single multiplier is wrong. Anthropic has a write premium and a
very cheap read; Gemini has no write premium and a different read price. A global
1.25× would systematically overprice Gemini switches.
*Follow-up: Where do the prices come from?* `docs/PI_API_1.8.0.md` §8, read from
the providers' pricing pages on 2026-12-11.

**Q21. Did the estimates match actual cost?**
A: The **receipt** matches actual provider cost to six decimals on real runs,
because it sums `usage.cost.total`. The **estimates** do not claim to match,
because they use a fixed prefix. That distinction is important: actual accounting
is verified; estimated switch cost is illustrative.
*Follow-up: Any discrepancy?* The policy prices Gemini cache read at `$0.03/M`,
while Pi's cost objects in the B run imply `$0.025/M`. The receipt uses Pi's
number, so Harbor and the receipt agree.

**Q22. Why do the price ratios matter?**
A: They decide whether a cheap model can pay for a switch. Sonnet 5.5 vs Gemini
Flash-Lite is 8.0× on input, 6.67× on output, and 3.33× on cached read. A cached
read is the hardest dimension to clear, which is why Flash-Lite was chosen over
`gemini-3-flash-preview` (2.0× cached read).
*Follow-up: Is the cheaper model good enough?* Not proven. Cost ratio says nothing
about task success; the benchmark is the missing evidence.

### Rate limiting and reliability

**Q23. Why rate limit at all?**
A: The Gemini key is on the free tier: 15 requests/min and 250,000 input
tokens/min. Real runs hit both limits with HTTP 429. The limiter is a protective
control, not a routing threshold.
*Follow-up: Why not just use a paid key?* That is a deployment choice; the limiter
still protects against accidental bursts and keeps the benchmark reproducible on
the free tier.

**Q24. Why delay instead of drop or reroute?**
A: Dropping a call breaks the agent's tool loop. Rerouting to another provider
would illegally cross providers mid-turn and would change the experiment. Waiting
preserves the call and the semantics.
*Follow-up: What is the cost of waiting?* Wall-clock latency. B2 took 18m23s
because 40 of 67 calls waited. That can hit agent timeouts, so timeout budgeting
matters.

**Q25. Why two limits?**
A: Request count and input tokens are separate quotas. A coding run can stay under
15 requests and still exceed 250k tokens, or vice versa. The token limit is
usually the binding one because prompts grow.
*Follow-up: How do you know the prompt size before the call?* A conservative
estimate: JSON character count / 4 + 256, minimum 1,000. After the call,
`reconcile` replaces it with the larger of estimate and actual.

**Q26. How is state shared across runs?**
A: `routed_pi.py` copies a host JSON file into the container before the run and
back after it. The limiter reads timestamps and token counts from that file, so a
new run respects the previous run's window.
*Follow-up: What breaks?* Concurrency. There is no cross-process lock, and the
read-modify-write is not transactional across containers. Runs must be
sequential. A corrupt or missing file starts an empty window, which is safe but
can under-protect.

**Q27. What happens on a 429?**
A: A 429 is a provider error, not a routing decision. The limiter is meant to
prevent it by waiting. If it still happens, the provider error surfaces and the
call is not billed. The B run preserved the exact 429 body; B2 shows the limiter
avoiding it with waits.
*Follow-up: Does the plugin retry?* No. Pi owns retry semantics; the router only
decides the model and delays before dispatch. A retry reason exists in the API,
but retry/direct were not exercised against real providers.

### Benchmarking and testing

**Q28. Explain A, B, Best.**
A: A is pinned Sonnet, B is pinned Gemini, Best is the router. All three use the
same `RoutedPi` subclass and plugin; A and B disable routing. That keeps the
limiter, accounting, trace, and receipt identical so only the model choice
differs.
*Follow-up: Is that a fair comparison?* Not fully. Pinned mode uses medium effort
while Best uses low when routine, and the runs used different harness versions
(A/B/Best predate the token limiter; B2 postdates it).

**Q29. What were the actual results?**
A: On the one held-out task attempted, all configs scored reward 0. A cost
$0.0659 over 6 calls, Best $0.0693 over 7 calls with zero switches, B $0.0240
over 11 calls but ended on a 429, and B2 $0.1211 over 67 calls with a pass-to-pass
regression. So the cheap model was cheaper on the shorter B attempt but more
expensive per task on the longer B2 attempt.
*Follow-up: Which config won?* None solved the task. The only defensible claim is
that the mechanism and accounting work, not that routing improved outcomes.

**Q30. Why didn't Best switch?**
A: The engine proposed cheap on every routine turn, but the policy required two
clean turns before stepping down. Clean turns are counted only on later user
turns, and a Harbor task has one user instruction. The trace shows
`step_down_not_earned` on all seven calls.
*Follow-up: Is that a bug?* It is a design/workload mismatch. The rule is testable
and intentional, but it is unreachable for single-turn tasks. It needs either a
different definition of a turn or a different step-down signal.

**Q31. What are the five held-out tasks and how many did you run?**
A: `nesquena__hermes-webui-330_interface`, `pyinfra-dev__pyinfra-1679_interface`,
`copier-org__copier-2646`, `olofk__fusesoc-776_interface`, and
`sigma67__ytmusicapi-909_interface`. I ran only the first. The 15-run matrix is
not complete.
*Follow-up: Why only one?* Time and the free-tier rate limit; each Geminin run can
take many minutes or hit quota. The honest answer is that the benchmark is
partial.

**Q32. What is fail_to_pass vs pass_to_pass?**
A: `fail_to_pass` tests should go from failing to passing after the fix.
`pass_to_pass` tests should remain passing. A pass_to_pass failure is a
regression. B2 had one, which is why its outcome is worse than the headline
reward 0 suggests.
*Follow-up: Why does that matter if reward is 0 anyway?* It shows the cheap model
kept working and made a harmful change. Cost per outcome is not just about
whether the task passed; a regression is active damage.

**Q33. How did you test without spending money?**
A: The mock-provider suite disables `fetch` and uses an in-process fake provider
that prices usage from the policy rows. It drives the real plugin and asserts
traces, receipts, policy, history, limiter, and error paths. The preflight also
makes no API calls.
*Follow-up: What doesn't the mock prove?* Real wire formats, real cache behavior,
and provider-specific errors. The mock speaks one OpenAI-compatible protocol for
both providers.

**Q34. What did the mock prove that the real test didn't?**
A: The mock proved that a mid-run model change reaches the next request, including
across providers, and that Pi persists the dispatched model. The real test found
the provider constraint (the 400) that the mock could not show.
*Follow-up: Why do both?* The mock isolates Pi's dispatch; the real test exposes
provider policy. Neither alone is enough.

**Q35. What failed in Harbor injection?**
A: No extension flag, so I subclassed `Pi`. Then the upload excluded
`node_modules`, so `yaml` was missing; kept it. Then keys were empty because
`.env` was not sourced; sourced it and later moved to a 0600 secrets file. Then
stale traces appeared; excluded and deleted them. Then Gemini 429s; added the
limiter. Each fix has a job artifact.
*Follow-up: Which was your bug?* The upload and stale trace were mine. The 429 and
network failures were external constraints.

**Q36. How do you know the accounting is correct?**
A: The receipt sums `usage.cost.total` from Pi. On real runs, it matches Harbor's
`cost_usd` to six decimals (smoke: `0.041316`; initial Gemini: `0.03253995`; A:
`0.0658534`). I also recomputed the Anthropic tuning run from price rows and got
the exact `$0.0529612`.
*Follow-up: What about Gemini cache pricing?* The receipt uses Pi's number; the
policy estimate uses `$0.03/M` while Pi's cost objects imply `$0.025/M`. The
receipt/Harbor agreement is what is verified.

**Q37. What is not tested or verified?**
A: A full 15-run matrix; a real mid-turn switch after the history guard; a real
`reason=retry` or `reason=direct`; latency-gate enforcement (not implemented);
concurrent safe rate-state sharing; the scorer's quality; the effects of
compaction on real long tasks; and cost-per-solved-task. All are listed in
`KNOWN_GAPS.md`.
*Follow-up: Which gap worries you most?* The benchmark gap. Without the matrix,
there is no evidence of a win, only evidence that the machinery works.

**Q38. How would you scale this to the full 15-run matrix?**
A: Freeze one harness commit, run sequentially, persist the shared rate state,
record p50/p95 from trace timestamps, and keep every failure artifact. Add a
timeout budget for the Gemini waits. Then report cost per solved task and
fail_to_pass/pass_to_pass per config. Do not compare runs made on different
harness versions.
*Follow-up: What if the free tier is too slow?* Use a paid key or reduce calls;
the limiter's waits are correct but expensive in wall-clock time.

### Security, trade-offs, behavioural

**Q39. How are API keys handled?**
A: The host writes only the two provider keys to a temp file, chmods it 0600,
uploads it to `/tmp/copperline/secrets/agent.env`, and the extension reads it at
import. Keys never go in `--ae`, command lines, or the scoped environment. The
loader refuses a file with group/other permissions and never logs values.
*Follow-up: Is the key safe in the container?* It is readable by the agent account
inside the task container, which is necessary for the provider call. The upload
excludes `.env`, and the repo copy drops it. This is appropriate for a benchmark
container, not for a multi-tenant production host.

**Q40. What would you do differently?**
A: Define the benchmark objective before building: cost per solved task, on a
fixed matrix, with a fixed effort setting. Then fix "turn" semantics and the
step-down rule. Then add real prompt-size estimation and latency tracking. I
would also build the history guard before the first real switch attempt, not
after the 400.
*Follow-up: What would you keep?* The engine/policy split, the asymmetric
transition table, the actual-cost receipt, and the evidence-first notes. Those
held up under real runs.

**Q41. Tell me about a bug you found and fixed.**
A: The upload excluded `node_modules`, so the plugin failed to load with
`Cannot find module 'yaml'`. The host tests passed because the host had the
dependency; only the container path failed. I kept `node_modules` in the upload
and documented why. The lesson is to test the deployment path, not just the
unit path.
*Follow-up: Another one?* Stale trace lines from the uploaded repo; fixed by
excluding `traces` and deleting the container trace before the run.

**Q42. What is the most important limitation to state in an interview?**
A: The benchmark is incomplete and does not show a win. The router works, the
policy is enforced, the accounting matches, and the provider constraint is
handled by construction. But one held-out task, one trial, reward 0 everywhere,
zero switches in Best, and a pass-to-pass regression in B2 are not evidence of
savings or quality.
*Follow-up: Then why is the project valuable?* It produced a working per-call
routing mechanism, a measured provider constraint, a cache-aware cost model, a
safe rate limiter, and an honest evidence trail. Those are reusable even though
the benchmark verdict is still open.

---

## 9. Speaking practice

### 9.1 The 30-second version

> I built a model router for the Pi coding agent. Before every LLM call it picks
> Claude Sonnet or Gemini Flash-Lite, sets the thinking level, enforces a policy,
> and checks that the provider can accept the conversation. It prices the switch
> against the prompt cache and records every decision. The routing path works end
> to end inside Harbor, but the benchmark is incomplete: one held-out task, all
> configs scored zero, and the routed config never switched. So I can defend the
> mechanism and the accounting, not a cost win yet.

### 9.2 The 1-minute version

> The project is a per-call router for Pi 1.8.0. The problem is that running every
> coding call on the strongest model is expensive, but a naive switch to a cheap
> model can cost more because it invalidates the prompt cache, and some
> cross-provider switches are illegal.
>
> I built a Pi extension with two layers: an engine that proposes a model from
> signals like failed tests and repeated edits, and a policy that decides what is
> allowed — allowed models, a cost ceiling, a sensitive-path floor, step-up and
> step-down rules, and an asymmetric provider transition table. A history guard
> blocks Claude-to-Gemini mid-turn switches because Gemini requires a
> `thoughtSignature` that Claude tool calls do not have.
>
> I also built the Harbor harness: a Python subclass that injects the plugin and
> secrets, a shared rate limiter for Gemini's free tier, JSONL traces, and a
> receipt that matches the provider's actual cost.
>
> The honest result: the mechanism and accounting are verified. The benchmark is
> not. I ran only one of five held-out tasks, every config scored zero, and the
> routed config never switched because the step-down rule could not be earned on
> a single-user-turn task.

### 9.3 The 3-minute version

> **Problem.** A coding agent makes many model calls. Strong models are expensive;
> cheap models may fail or loop. A router that switches models also has to deal
> with two things people forget: the prompt cache and provider compatibility. A
> new model cannot read the old model's cache, so a switch pays for a new prefix.
> And in this project, Gemini rejects a mid-turn continuation whose latest
> assistant turn contains Claude tool calls without a Gemini `thoughtSignature`.
>
> **What I built.** It is a Pi 1.8.0 extension. Pi calls `route()` before every
> request with the reason, previous model, messages, and session state. I merge
> state, update counters, build signals, and ask an engine for a proposal. Then I
> estimate stay-versus-switch cost, apply the policy, run the history guard, wait
> on the Gemini rate limiter if needed, and return a physical model and thinking
> level. After the call, I accumulate real tokens and cost and write a JSONL
> trace. At shutdown I print a receipt.
>
> The policy is separate from the engine on purpose. The engine can propose, but
> the policy enforces the allowlist, cost ceiling, `payments/` and `auth/` floor,
> step-up and step-down rules, and the legal transitions. The transition table is
> asymmetric: Gemini to Claude anywhere, Claude to Gemini only on a new user turn.
> The history guard is a second, narrower check on the latest assistant tool calls.
>
> **Harbor.** Harbor's Pi adapter has no extension flag, so I subclassed its `Pi`
> agent. The subclass uploads the repo, drops `.env` and traces, symlinks the
> plugin into Pi's extension directory, uploads keys as a 0600 file, copies a
> shared rate-limit state in and out, and runs Pi. The limiter uses two sliding
> windows, requests and input tokens, because the free tier has both a 15-per-
> minute and a 250,000-token-per-minute limit. It waits; it never drops a call.
>
> **Evidence.** The mock proved a mid-run model change reaches the wire, even
> across providers. Real providers showed the 400 and the cache read/write split.
> Harbor runs showed the plugin loads, real calls happen, and the receipt matches
> Harbor's cost to six decimals. There are 126 TypeScript tests and 7 Python tests
> passing, and a no-cost preflight.
>
> **Result and limits.** The benchmark is not done. I ran only
> `nesquena__hermes-webui-330_interface`, not all five held-out tasks. A cost
> $0.0659, Best $0.0693 with zero switches, B $0.0240 but ended on a 429, and a
> longer B rerun cost $0.1211 and regressed a pass-to-pass test. All rewards were
> zero. So I can defend the mechanism, the provider constraint, and the
> accounting. I cannot claim a quality or cost win. The next steps are the full
> 15-run matrix, fixing the turn semantics so step-down is reachable, and
> reporting cost per solved task with latency.

### 9.4 Delivery tips

- Lead with the honest result. It builds credibility and prevents a follow-up
  from feeling like a gotcha.
- Keep the three-layer story: **engine proposes → policy decides → provider
  constraint protects**.
- Use one concrete number per claim: $0.0659 for A, 7 decisions with zero
  switches for Best, 40 waits in 67 calls for B2.
- When asked "did it work?", split the answer: mechanism yes, benchmark no.
- Do not say "we achieved savings". Say "the accounting is verified; the
  benchmark is incomplete".

### 9.5 Whiteboard sketch (draw this)

```text
signals -> ENGINE -> proposal
                         |
                         v
                    POLICY (allowlist, ceiling, floor, step-up/down)
                         |
                         v
                 HISTORY GUARD (Gemini latest tool calls)
                         |
                         v
                 RATE LIMITER (Gemini: 12/min, 200k tok/min)
                         |
                         v
                 physical model -> provider
                         |
                         v
              usage -> state -> JSONL trace -> receipt
```

### 9.6 Numbers to memorize

| Fact | Number |
|---|---|
| TypeScript tests | 126 pass |
| Python harness tests | 7 pass (with Harbor on `PYTHONPATH`) |
| Sonnet 5.5 price (in / 5m write / read / out per 1M) | $2.00 / $2.50 / $0.10 / $10.00 |
| Gemini Flash-Lite price (in / write / read / out per 1M) | $0.25 / $0.00 / $0.03 / $1.50 |
| Strong vs cheap ratios | 8.0× input, 6.67× output, 3.33× cached read |
| Tuning run cost | $0.0529612, 5 calls, p50 4.57 s, max 8.28 s |
| A cost / calls | $0.0658534 / 6 |
| B (18:10) cost / calls | $0.023990975 / 11, ended on 429 |
| B2 cost / calls | $0.121120375 / 67, 40 waits, pass-to-pass regression |
| Best cost / calls / switches | $0.0692961 / 7 / 0 |
| Rewards | 0.0 for all configs |
| Rate limit | 12 requests/min, 200,000 input tokens/min |
| Free tier | 15 requests/min, 250,000 input tokens/min |
| Planned matrix | 5 tasks × 3 configs = 15 runs |
| Completed held-out tasks | 1 of 5 |

---

## 10. Study plan

### 10.1 What to learn first

**Priority 1 — be able to draw and narrate the lifecycle.**
Read `plugin/router.ts` top to bottom once, then `src/policy/evaluator.ts`.
For each call, know the order: state → signals → engine → estimate → policy →
history → limiter → dispatch → usage → trace. If you can do this without notes,
most interview questions become easy.

**Priority 2 — the provider constraint.**
Read `harness/real-provider/OBSERVED-2026-12-11.md` and
`src/policy/history.ts`. Be able to explain why Claude → Gemini fails mid-turn,
why older turns are fine, and why the fix is a policy rule rather than a retry.

**Priority 3 — the cache cost model.**
Read `src/cost/estimator.ts` and `docs/PI_API_1.8.0.md` §8-10. Be able to compute
the A run's cost from its receipt tokens. Know why Gemini has no write premium and
why cross-provider reuse is zero.

**Priority 4 — the benchmark reality.**
Read the result and verifier files in
`jobs/official/nesquena__hermes-webui-330_interface/`. Know the exact numbers,
the difference between A, B, B2, and Best, and the three benchmark limitations:
one task, one trial, zero switches.

**Priority 5 — the limiter.**
Read `src/rate/limiter.ts` and explain the two windows, the wait-not-drop rule,
the shared state file, and the concurrency gap. Know the 429 artifacts.

### 10.2 A three-day plan

**Day 1 — architecture and policy (3-4 hours)**

- 45 min: read `README.md`, `DESIGN.md`, `POLICY.md`.
- 60 min: read `plugin/router.ts` and `src/policy/{types,loader,evaluator,history}.ts`.
- 45 min: run `npm test` and read `tests/adaptive.test.ts` and
  `tests/mock-provider.test.ts`.
- 30 min: draw the lifecycle from memory, then check it.
- 30 min: answer Q1-Q16 out loud.

**Day 2 — cost, rate limit, and Harbor (3-4 hours)**

- 45 min: `src/cost/estimator.ts`, `src/rate/limiter.ts`, `routed_pi.py`.
- 45 min: compute A, B, and Best costs from receipts; verify one by hand.
- 30 min: read `harness/harbor-injection/OBSERVED-2026-12-12-*.txt`.
- 30 min: read the A/B/B2/Best result and verifier files.
- 45 min: answer Q17-Q38 out loud.
- 30 min: practise the 1-minute and 3-minute versions.

**Day 3 — defence and gaps (2-3 hours)**

- 30 min: read `KNOWN_GAPS.md` and `FAILURES.md`; make sure every gap has a
  one-sentence answer.
- 45 min: mock interview with a timer: 5 architecture, 5 policy, 5 cost, 5
  benchmark, 3 behavioural.
- 30 min: whiteboard the architecture and the request lifecycle twice.
- 30 min: rehearse the 30-second and 1-minute versions until smooth.
- 30 min: review the numbers table; do not memorize numbers you cannot explain.

### 10.3 Hands-on exercises

1. **Run the suites.** `npm test`; then the Python tests with Harbor on
   `PYTHONPATH`. Note that the Python tests fail without it — that is a real
   environment dependency, not a code failure.
2. **Run the preflight.** `python3 harness/benchmark/preflight.py`. It makes no
   API calls. Read every check and know what it protects.
3. **Recompute a cost.** From A's receipt (`input=14`, `cacheRead=48,704`,
   `cacheWrite=17,290`, `output=1,773`), compute `$0.0658534` from the price rows.
4. **Read a trace.** Open the Best trace and explain each field, especially
   `appliedRules`, `changed`, `signals.cleanTurns`, and `signals.turnsElapsed`.
5. **Trace a switch.** Open the switch observation and explain why the call was
   dispatched and why it failed with 400. Then explain what the history guard
   would do today.
6. **Trace a rate limit.** Open B2's trace and find a line with a large
   `rateLimitWaitMs`. Explain which window caused the wait and why the call was
   not dropped.
7. **Explain the gap.** Write three sentences on why `preflight.py` can pass
   while held-out runs exist in `jobs/official/`.

### 10.4 Flashcards

| Prompt | Answer |
|---|---|
| Why asymmetric transitions? | Gemini rejects unsigned foreign tool calls mid-turn; Gemini → Claude is safe. |
| Why not retry the 400? | A retry still lacks a signature; make it impossible instead. |
| Why is a switch a write? | The new model cannot reuse the old prefix; Anthropic charges a write, Gemini charges full input on a miss. |
| Why per-provider prices? | Write/read behavior differs; a global multiplier is wrong. |
| Why delay on 429? | Dropping breaks the tool loop; rerouting is illegal mid-turn. |
| Why two rate limits? | Requests and input tokens are separate quotas; tokens bind first. |
| Why did Best not switch? | Step-down needs 2 clean turns; a single-user-turn task only counts later user turns. |
| Why did A/B use the plugin? | To keep limiter, accounting, trace, and receipt identical. |
| What is verified? | Mechanism, policy, provider constraint, accounting, limiter behavior. |
| What is not? | Full matrix, real post-fix switch, retry/direct, latency gate, cost win. |

### 10.5 Final 24-hour checklist

- [ ] Can I draw the architecture and lifecycle from memory?
- [ ] Can I explain the 400 without notes?
- [ ] Can I compute A's cost from its receipt?
- [ ] Can I state the benchmark result and its three biggest limitations?
- [ ] Can I name the five held-out tasks and say only one was run?
- [ ] Can I explain why the routed config never switched?
- [ ] Can I explain why A/B/Best are not a perfectly fair comparison?
- [ ] Can I explain the limiter's two windows and the concurrency gap?
- [ ] Can I give the 30-second, 1-minute, and 3-minute versions without reading?
- [ ] Do I always separate implemented, tested, and verified?

---

## Appendix A — Evidence index

| Claim | Artifact |
|---|---|
| Mid-run model change reaches the wire | `harness/mock/OBSERVED-2026-12-11.txt` |
| Real cross-provider constraint and cache split | `harness/real-provider/OBSERVED-2026-12-11.md` |
| Tuning cost and p50 | `harness/tuning/OBSERVED-2026-12-11.md` |
| Plugin loads and real calls inside Harbor | `harness/harbor-injection/OBSERVED-2026-12-12-smoke.txt` |
| Initial Gemini selection, 15 real responses | `harness/harbor-injection/OBSERVED-2026-12-12-initial-gemini.txt` |
| Switch decision and 400 | `harness/harbor-injection/OBSERVED-2026-12-12-switch.txt` |
| Gemini 429 body | `harness/harbor-injection/OBSERVED-2026-12-12-429.txt` |
| A result and verifier | `jobs/official/.../A/2026-12-12__17-50-28/` |
| B setup failure | `jobs/official/.../B/2026-12-12__18-05-03/` |
| B 429 run | `jobs/official/.../B/2026-12-12__18-10-55/` |
| B2 completed rerun and regression | `jobs/official/.../B2/2026-12-12__19-11-52/` |
| Best run, zero switches | `jobs/official/.../Best/2026-12-12__18-17-49/` |
| Known gaps | `KNOWN_GAPS.md` |
| Proposed thresholds | `POLICY.md`, `policy/route-policy.yaml`, `DESIGN.md` §2 |

## Appendix B — Environment variables

| Variable | Meaning |
|---|---|
| `ROUTE_ENGINE` | `rule` or `scorer` (default `rule`). |
| `ROUTE_DISABLED` | `1` pins one model and disables routing. |
| `ROUTE_PIN_MODEL` | Physical model used in pinned mode. |
| `ROUTE_POLICY_PATH` | Absolute policy path inside the container. |
| `ROUTE_TRACE_PATH` | Absolute JSONL trace path. |
| `ROUTE_RATE_STATE_PATH` | Shared limiter state file. |
| `ROUTE_SECRETS_PATH` | 0600 secrets file. |
| `ROUTE_RATE_LIMIT_RPM` | Request limit (default 12). |
| `ROUTE_RATE_WINDOW_MS` | Request window (default 60000). |
| `ROUTE_RATE_TOKEN_BUDGET` | Input-token limit (default 200000). |
| `ROUTE_RATE_TOKEN_WINDOW_MS` | Token window (default 60000). |
| `COPPERLINE_REPO_ROOT` | Host repo root uploaded by `RoutedPi`. |
| `COPPERLINE_POLICY_REL` | Policy path relative to the repo. |
| `COPPERLINE_RATE_STATE` | Host path for the shared rate state. |
| `COPPERLINE_ALLOW_HELDOUT` | Must be `1` to run a held-out task. |

## Appendix C — One-paragraph honest summary

This project built a working per-call model router for Pi 1.8.0, with a clean
engine/policy split, an asymmetric provider transition table derived from a real
Gemini error, a cache-aware cost model, a shared two-window rate limiter, secure
key handling, JSONL traces, and a receipt whose cost matches real provider usage.
It was tested with 126 TypeScript tests and 7 Python tests, and it was verified
end to end inside Harbor. It has not yet demonstrated a quality or cost win: only
one of five held-out tasks was run, every configuration scored reward 0, the
routed configuration never switched, and the one longer cheap run cost more and
regressed a previously passing test. The next step is a fixed 15-run matrix with
corrected turn semantics, consistent effort, latency measurement, and cost per
solved task.
