// End-to-end routing tests with mock providers.
// No network is used: global fetch throws if anything tries to call out.
// Cost values are computed from the price rows in policy/route-policy.yaml,
// the same rows Pi uses, so accounting and trace math is checked, not mocked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import plugin from "../plugin/router.ts";
import { loadPolicy } from "../src/policy/loader.ts";

globalThis.fetch = (() => {
  throw new Error("network disabled in mock-provider tests");
}) as any;

const policy = loadPolicy("policy/route-policy.yaml");
const STRONG = policy.models.strong; // anthropic/claude-sonnet-5-5
const CHEAP = policy.models.cheap; // google/gemini-3.1-flash-lite
const PRICES: Record<string, { input: number; cacheWrite: number; cacheRead: number; output: number }> = {
  [STRONG]: { input: 2.0, cacheWrite: 2.5, cacheRead: 0.1, output: 10.0 },
  [CHEAP]: { input: 0.25, cacheWrite: 0.0, cacheRead: 0.03, output: 1.5 },
};

function splitModel(m: string): [string, string] {
  const i = m.indexOf("/");
  return [m.slice(0, i), m.slice(i + 1)];
}

interface MockUsage {
  input?: number;
  cacheRead?: number;
  cacheWrite?: number;
  output?: number;
}

interface MockProviderOptions {
  fail?: boolean;
}

interface MockReply {
  provider: string;
  modelId: string;
  text: string;
  responseId: string;
  usage: {
    input: number;
    cacheRead: number;
    cacheWrite: number;
    output: number;
    totalTokens: number;
    cost: { input: number; cacheRead: number; cacheWrite: number; output: number; total: number };
  };
}

// A stand-in for Pi's provider layer. It returns canned responses and prices
// them with the policy rows, exactly as the real provider report would.
function createMockProvider() {
  const requests: { model: string; usage: MockUsage }[] = [];
  let counter = 0;

  function call(model: string, usage: MockUsage = {}, opts: MockProviderOptions = {}): MockReply {
    requests.push({ model, usage });
    if (opts.fail) throw new Error(`mock provider error for ${model}`);
    const p = PRICES[model];
    if (!p) throw new Error(`mock provider has no price row for ${model}`);
    const input = usage.input ?? 1000;
    const cacheRead = usage.cacheRead ?? 2000;
    const cacheWrite = usage.cacheWrite ?? 0;
    const output = usage.output ?? 100;
    const cost = {
      input: (input / 1e6) * p.input,
      cacheRead: (cacheRead / 1e6) * p.cacheRead,
      cacheWrite: (cacheWrite / 1e6) * p.cacheWrite,
      output: (output / 1e6) * p.output,
      total: 0,
    };
    cost.total = cost.input + cost.cacheRead + cost.cacheWrite + cost.output;
    const [provider, modelId] = splitModel(model);
    counter += 1;
    return {
      provider,
      modelId,
      text: `mock response ${counter} from ${model}`,
      responseId: `mock-msg-${counter}`,
      usage: { input, cacheRead, cacheWrite, output, totalTokens: input + cacheRead + cacheWrite + output, cost },
    };
  }

  return { call, requests };
}

function makeHarness(opts: { modelExists?: (provider: string, id: string) => boolean; disabled?: boolean; policyPath?: string } = {}) {
  const tracePath = join(mkdtempSync(join(tmpdir(), "mockroute-")), "decisions.jsonl");
  process.env.ROUTE_TRACE_PATH = tracePath;
  delete process.env.ROUTE_DISABLED;
  delete process.env.ROUTE_POLICY_PATH;
  if (opts.disabled) process.env.ROUTE_DISABLED = "1";
  if (opts.policyPath) process.env.ROUTE_POLICY_PATH = opts.policyPath;

  const handlers: Record<string, Function[]> = {};
  const commands: Record<string, any> = {};
  const notices: string[] = [];
  let virtual: any = null;

  const pi: any = {
    on: (ev: string, fn: Function) => {
      (handlers[ev] ??= []).push(fn);
    },
    registerVirtualModel: (spec: any) => {
      virtual = spec;
    },
    registerCommand: (name: string, def: any) => {
      commands[name] = def;
    },
  };
  plugin(pi);

  const exists = opts.modelExists ?? (() => true);
  const ctx: any = {
    modelRegistry: {
      find: (provider: string, id: string) =>
        exists(provider, id) ? { provider, id, name: id } : null,
    },
    ui: { notify: (text: string) => notices.push(text) },
  };

  const provider = createMockProvider();
  let state: any = null;
  let previous: any = null;
  const getState = () => state;

  async function emit(event: string, payload: any) {
    for (const fn of handlers[event] ?? []) await fn(payload);
  }

  async function turn(
    reason: string,
    usage: MockUsage = {},
    turnOpts: MockProviderOptions & { stateOverride?: any } = {},
  ) {
    const res = virtual.route(
      {
        reason,
        state: turnOpts.stateOverride ?? state,
        previous: previous ? { model: previous } : null,
      },
      ctx,
    );
    state = res.state;
    previous = res.model;
    const modelStr = `${res.model.provider}/${res.model.id}`;
    let reply: MockReply | null = null;
    try {
      reply = provider.call(modelStr, usage, turnOpts);
    } finally {
      if (reply) {
        await emit("message_end", { message: { role: "assistant", model: res.model.id, usage: reply.usage } });
      }
    }
    return { res, reply: reply as MockReply, modelStr, state };
  }

  function traceLines(): any[] {
    try {
      return readFileSync(tracePath, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l));
    } catch {
      return [];
    }
  }

  async function receipt() {
    await commands["route-receipt"].handler("", ctx);
    return notices[notices.length - 1];
  }

  async function status() {
    await commands["route"].handler("", ctx);
    return notices[notices.length - 1];
  }

  return { pi, ctx, handlers, commands, notices, provider, emit, turn, traceLines, receipt, status, getState };
}

function close(a: number, b: number, eps = 1e-12) {
  assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);
}

test("same-model routing: routine turns stay on the strong tier until step-down is earned", async () => {
  const h = makeHarness();
  const t1 = await h.turn("user");
  assert.equal(t1.modelStr, STRONG);
  assert.equal(h.traceLines().at(-1).changed, false);

  const t2 = await h.turn("user");
  assert.equal(t2.modelStr, STRONG, "one clean turn is not enough to step down");

  // Third clean user turn earns the step down.
  const t3 = await h.turn("user");
  assert.equal(t3.modelStr, CHEAP);
  assert.equal(h.traceLines().at(-1).changed, true);

  // Further routine turns stay on the same (cheap) model, no new switch.
  const t4 = await h.turn("continuation");
  const t5 = await h.turn("continuation");
  assert.equal(t4.modelStr, CHEAP);
  assert.equal(t5.modelStr, CHEAP);
  assert.equal(h.traceLines().at(-1).changed, false);
  assert.equal(h.traceLines().at(-1).appliedRules.length, 0);
});

test("switch cheap -> strong on a failing tool result", async () => {
  const h = makeHarness();
  await h.turn("user");
  await h.turn("user");
  const cheap = await h.turn("user");
  assert.equal(cheap.modelStr, CHEAP);

  await h.emit("tool_result", { toolName: "bash", isError: true });
  const up = await h.turn("continuation");
  assert.equal(up.modelStr, STRONG, "a failed command steps up to the strong tier");
  assert.equal(up.res.thinkingLevel, "high");

  const rec = h.traceLines().at(-1);
  assert.equal(rec.changed, true);
  assert.equal(rec.final, STRONG);
  assert.equal(rec.proposed, STRONG);
  assert.deepEqual(rec.appliedRules, []);
  assert.equal(rec.engineOutput.reason, "failed_commands");
});

test("switch strong -> cheap only on a user turn, blocked mid-turn", async () => {
  const h = makeHarness();
  await h.turn("user");
  await h.turn("user");

  // Two clean turns are now earned (set explicitly, as after earlier user turns),
  // but a continuation cannot cross providers.
  const earned = { ...h.getState(), cleanTurns: policy.step_down_clean_turns };
  const blocked = await h.turn("continuation", {}, { stateOverride: earned });
  assert.equal(blocked.modelStr, STRONG);
  assert.deepEqual(h.traceLines().at(-1).appliedRules, ["transition_not_allowed"]);

  const allowed = await h.turn("user");
  assert.equal(allowed.modelStr, CHEAP);
  assert.equal(h.traceLines().at(-1).changed, true);
  assert.deepEqual(h.traceLines().at(-1).appliedRules, []);
});

test("sensitive-path floor forces the strong tier from tool_call paths, and beats the ceiling", async () => {
  const h = makeHarness();
  await h.turn("user");
  await h.turn("user");
  const cheap = await h.turn("user");
  assert.equal(cheap.modelStr, CHEAP);

  await h.emit("tool_call", { toolName: "edit", input: { path: "auth/session.py" } });
  const floored = await h.turn("continuation");
  assert.equal(floored.modelStr, STRONG);
  const rec = h.traceLines().at(-1);
  assert.ok(rec.appliedRules.includes("sensitive_path_floor"));
  assert.equal(rec.signals.sensitivePathsTouched, true);

  // Floor still wins when the task cost is over the ceiling.
  await h.emit("tool_call", { toolName: "write", input: { path: "payments/ledger.py" } });
  const overCeiling = { ...h.getState(), costSoFar: policy.ceiling_usd + 0.5 };
  const both = await h.turn("continuation", {}, { stateOverride: overCeiling });
  assert.equal(both.modelStr, STRONG);
  assert.ok(h.traceLines().at(-1).appliedRules.includes("cost_ceiling"));
  assert.ok(h.traceLines().at(-1).appliedRules.includes("sensitive_path_floor"));
});

test("step-up on the 3rd same-region edit", async () => {
  const h = makeHarness();
  await h.turn("user");
  await h.turn("user");
  const cheap = await h.turn("user");
  assert.equal(cheap.modelStr, CHEAP);

  for (let i = 0; i < 3; i += 1) {
    await h.emit("tool_call", { toolName: "edit", input: { path: "src/a2a/server/request_handlers/default_request_handler.py", line: 10 } });
  }
  const up = await h.turn("continuation");
  assert.equal(up.modelStr, STRONG);
  assert.ok(h.traceLines().at(-1).appliedRules.includes("step_up"));
  assert.equal(h.traceLines().at(-1).signals.repeatedEdits, 3);
});

test("step-down is gated: 1 clean turn does not switch, 2 do", async () => {
  const h = makeHarness();
  await h.turn("user");
  const one = await h.turn("user");
  assert.equal(one.modelStr, STRONG);
  assert.deepEqual(h.traceLines().at(-1).appliedRules, ["step_down_not_earned"]);

  const two = await h.turn("user");
  assert.equal(two.modelStr, CHEAP);
  assert.deepEqual(h.traceLines().at(-1).appliedRules, []);
});

test("cost estimation: stay/switch/delta match the policy price rows", async () => {
  const h = makeHarness();
  await h.turn("user");
  await h.turn("user");
  await h.turn("user"); // strong -> cheap
  let rec = h.traceLines().at(-1);
  // Stay: 4000 cached @0.10 + 4000 @2.00 + 500 out @10.00
  close(rec.estimatedStayCost, 0.0134, 1e-9);
  // Switch: 8000 @0.25 (Gemini input) + 500 out @1.50
  close(rec.estimatedSwitchCost, 0.00275, 1e-9);
  close(rec.estimatedDelta, -0.01065, 1e-9);
  close(rec.estimatedDelta, rec.estimatedSwitchCost - rec.estimatedStayCost, 1e-12);
  assert.match(rec.cacheAssumption, /no write premium/);
  assert.equal(rec.cacheWarm, true);

  // cheap -> strong: stay 4000 @0.03 + 4000 @0.25 + 500 @1.50; switch 8000 @2.50 + 500 @10.00
  await h.emit("tool_result", { toolName: "test", isError: true });
  await h.turn("continuation");
  rec = h.traceLines().at(-1);
  close(rec.estimatedStayCost, 0.00187, 1e-9);
  close(rec.estimatedSwitchCost, 0.025, 1e-9);
  close(rec.estimatedDelta, 0.02313, 1e-9);
  assert.match(rec.cacheAssumption, /cache write/);
});

test("compaction marks the cache cold before the next estimate", async () => {
  const h = makeHarness();
  await h.turn("user");
  await h.turn("user");
  await h.emit("session_compact", {});
  await h.turn("user");
  const rec = h.traceLines().at(-1);
  assert.equal(rec.cacheWarm, false);
  assert.equal(rec.cacheAssumption.includes("no write premium"), true);
  // Cold stay: full 8000 @2.00 + 500 out @10.00
  close(rec.estimatedStayCost, 0.021, 1e-9);
  close(rec.estimatedSwitchCost, 0.00275, 1e-9);
  close(rec.estimatedDelta, -0.01825, 1e-9);
});

test("trace records every call and the receipt shows both models, switches and cost", async () => {
  const h = makeHarness();
  await h.turn("user");
  await h.turn("user");
  const cheap = await h.turn("user");
  await h.emit("tool_result", { toolName: "test", isError: true });
  const up = await h.turn("continuation");

  const lines = h.traceLines();
  assert.equal(lines.length, 4);
  assert.deepEqual(
    lines.map((l) => l.final),
    [STRONG, STRONG, CHEAP, STRONG],
  );
  for (const l of lines) {
    assert.ok(typeof l.ts === "string" && l.ts.length > 0);
    assert.ok(["user", "continuation", "retry", "direct"].includes(l.reason));
    assert.equal(typeof l.estimatedStayCost, "number");
    assert.equal(typeof l.estimatedSwitchCost, "number");
    assert.equal(typeof l.cacheWarm, "boolean");
    assert.equal(l.engine, "rule");
  }
  assert.equal(lines[2].changed, true);
  assert.equal(lines[3].changed, true);

  const strongUsage = up.reply.usage.cost.total; // 1000 in + 2000 cacheRead + 100 out on Sonnet
  close(strongUsage, 0.0032, 1e-9);
  close(cheap.reply.usage.cost.total, 0.00046, 1e-9);

  const text = await h.receipt();
  assert.match(text, /model mix: \{"anthropic\/claude-sonnet-5-5":3,"google\/gemini-3\.1-flash-lite":1\}/);
  assert.match(text, /switches: 2/);
  close(0.0032 * 3 + 0.00046, 0.01006, 1e-9);
  assert.match(text, /total cost \(actual\): \$0\.010060/);
  // cache hit rate = 2000 / (1000 + 2000 + 0)
  assert.match(text, /cache hit rate: 66\.7%/);

  const statusText = await h.status();
  assert.match(statusText, /current=anthropic\/claude-sonnet-5-5/);
  assert.match(statusText, /why=anthropic\/claude-sonnet-5-5/);
});

test("provider error: the failure surfaces, records no usage, and a retry steps up", async () => {
  const h = makeHarness();
  await h.turn("user");
  await h.turn("user");
  await h.turn("user"); // now on cheap

  await assert.rejects(() => h.turn("continuation", {}, { fail: true }), /mock provider error/);
  // The failed call is not billed: receipt cost is still only the three earlier calls.
  const before = await h.receipt();
  assert.match(before, /total cost \(actual\): \$0\.006860/);

  // Pi retries after the provider error; the router may step up on the retry reason.
  await h.emit("tool_result", { toolName: "bash", isError: true });
  const retry = await h.turn("retry");
  assert.equal(retry.modelStr, STRONG);
  assert.equal(h.traceLines().at(-1).reason, "retry");
  assert.equal(h.traceLines().at(-1).changed, true);
  assert.equal(h.traceLines().at(-1).appliedRules.length, 0);
});

test("unknown model fails loudly and writes no trace line", async () => {
  const h = makeHarness({ modelExists: (p, i) => !(p === "google" && i === "gemini-3.1-flash-lite") });
  // First call resolves the strong model, so routing works.
  await h.turn("user");
  await h.turn("user");
  const before = h.traceLines().length;
  await assert.rejects(() => h.turn("user"), /router: no model google\/gemini-3\.1-flash-lite/);
  assert.equal(h.traceLines().length, before, "no fabricated decision when the model is missing");
});

test("disabled mode pins the strong model and records no switches", async () => {
  const h = makeHarness({ disabled: true });
  const a = await h.turn("user");
  const b = await h.turn("continuation", {}, { stateOverride: { disabled: true, currentProvider: "anthropic", currentId: "claude-sonnet-5-5" } });
  assert.equal(a.modelStr, STRONG);
  assert.equal(b.modelStr, STRONG);
  const text = await h.receipt();
  assert.match(text, /switches: 0/);
  delete process.env.ROUTE_DISABLED;
});

test("switch test policy forces a real strong -> cheap decision on call 2", async () => {
  const h = makeHarness({ policyPath: "harness/harbor-injection/test-policy-switch.yaml" });
  const first = await h.turn("user");
  assert.equal(first.modelStr, STRONG, "call 1 is strong and its cost is recorded");
  const second = await h.turn("continuation");
  assert.equal(second.modelStr, CHEAP, "the ceiling rule must switch to cheap on call 2");
  const rec = h.traceLines().at(-1);
  assert.equal(rec.changed, true);
  assert.deepEqual(rec.appliedRules, ["cost_ceiling"]);
});

test("no network: the mock suite never calls fetch", () => {
  assert.throws(() => (globalThis.fetch as any)("https://api.anthropic.com"), /network disabled/);
});
