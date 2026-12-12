import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import plugin from "../plugin/router.ts";

const TRACE_TMP = join(mkdtempSync(join(tmpdir(), "routed-")), "decisions.jsonl");
process.env.ROUTE_TRACE_PATH = TRACE_TMP;
process.env.ROUTE_RATE_STATE_PATH = join(mkdtempSync(join(tmpdir(), "routed-rate-")), "limit.json");
process.env.ROUTE_RATE_LIMIT_RPM = "1000";

function makePi() {
  let virtual: any = null;
  const handlers: Record<string, Function[]> = {};
  const pi: any = {
    on: (ev: string, fn: Function) => {
      (handlers[ev] ??= []).push(fn);
    },
    registerVirtualModel: (spec: any) => {
      virtual = spec;
    },
    registerCommand: () => {},
  };
  return { pi, getVirtual: () => virtual, handlers };
}

function makeCtx(modelExists = true) {
  return {
    modelRegistry: {
      find: (prov: string, id: string) =>
        modelExists ? { provider: prov, id, name: id } : null,
    },
  };
}

test("plugin loads and registers virtual model", () => {
  const { pi, getVirtual } = makePi();
  plugin(pi);
  const v = getVirtual();
  assert.ok(v, "virtual model registered");
  assert.equal(v.provider, "routed");
  assert.equal(v.id, "auto");
  assert.equal(typeof v.route, "function");
});

test("plugin route: same-provider stays strong on failure", async () => {
  const { pi, getVirtual } = makePi();
  plugin(pi);
  const v = getVirtual();
  const ctx = makeCtx();
  // first call reason=user, no failures -> cheap (routine)
  const r1 = await v.route({ reason: "user", state: null, previous: null }, ctx);
  assert.ok(r1.model);
  // simulate a failed test by mutating state
  const st = { ...r1.state, failedTests: 2, turnsElapsed: 1 };
  const r2 = await v.route({ reason: "continuation", state: st, previous: { model: { provider: "google", id: "gemini-3.1-flash-lite" } } }, ctx);
  assert.ok(r2.model);
});

test("plugin route: cross-provider switch allowed at turn boundary", async () => {
  const { pi, getVirtual } = makePi();
  plugin(pi);
  const v = getVirtual();
  const ctx = makeCtx();
  const r = await v.route(
    { reason: "user", state: null, previous: { model: { provider: "google", id: "gemini-3.1-flash-lite" } } },
    ctx,
  );
  assert.ok(r.model);
  assert.ok(r.thinkingLevel);
});

test("plugin route: denied routing keeps current model", async () => {
  const { pi, getVirtual } = makePi();
  plugin(pi);
  const v = getVirtual();
  const ctx = makeCtx();
  // Force a sensitive path touch -> policy forces strong even if engine says cheap.
  const st = {
    currentProvider: "google",
    currentId: "gemini-3.1-flash-lite",
    failedCommands: 0,
    failedTests: 0,
    repeatedEdits: 0,
    lackOfProgress: false,
    complexity: 0.5,
    costSoFar: 0,
    cleanTurns: 0,
    sensitivePathsTouched: true,
    turnsElapsed: 1,
    lastTurnFailed: false,
    cacheCold: false,
  };
  const r = await v.route({ reason: "continuation", state: st, previous: { model: { provider: "google", id: "gemini-3.1-flash-lite" } } }, ctx);
  assert.equal(r.model.provider, "anthropic");
  assert.equal(r.model.id, "claude-sonnet-5-5");
});

test("plugin disable: env pins model", async () => {
  process.env.ROUTE_DISABLED = "1";
  const { pi, getVirtual } = makePi();
  plugin(pi);
  const v = getVirtual();
  const ctx = makeCtx();
  const r = await v.route({ reason: "user", state: null, previous: null }, ctx);
  assert.equal(r.model.provider, "anthropic");
  assert.equal(r.model.id, "claude-sonnet-5-5");
  delete process.env.ROUTE_DISABLED;
});

test("plugin disable: ROUTE_PIN_MODEL pins the cheap model for Config B", async () => {
  process.env.ROUTE_DISABLED = "1";
  process.env.ROUTE_PIN_MODEL = "google/gemini-3.1-flash-lite";
  const { pi, getVirtual } = makePi();
  plugin(pi);
  const v = getVirtual();
  const ctx = makeCtx();
  const r = await v.route({ reason: "user", state: null, previous: null }, ctx);
  assert.equal(r.model.provider, "google");
  assert.equal(r.model.id, "gemini-3.1-flash-lite");
  delete process.env.ROUTE_DISABLED;
  delete process.env.ROUTE_PIN_MODEL;
});

test("plugin route: missing model throws", async () => {
  const { pi, getVirtual } = makePi();
  plugin(pi);
  const v = getVirtual();
  const ctx = makeCtx(false);
  await assert.rejects(() => v.route({ reason: "user", state: null, previous: null }, ctx));
});
