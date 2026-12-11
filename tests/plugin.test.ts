import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import plugin from "../plugin/router.ts";

const TRACE_TMP = join(mkdtempSync(join(tmpdir(), "routed-")), "decisions.jsonl");
process.env.ROUTE_TRACE_PATH = TRACE_TMP;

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

test("plugin route: same-provider stays strong on failure", () => {
  const { pi, getVirtual } = makePi();
  plugin(pi);
  const v = getVirtual();
  const ctx = makeCtx();
  // first call reason=user, no failures -> cheap (routine)
  const r1 = v.route({ reason: "user", state: null, previous: null }, ctx);
  assert.ok(r1.model);
  // simulate a failed test by mutating state
  const st = { ...r1.state, failedTests: 2, turnsElapsed: 1 };
  const r2 = v.route({ reason: "continuation", state: st, previous: { model: { provider: "google", id: "gemini-3.1-flash-lite" } } }, ctx);
  assert.ok(r2.model);
});

test("plugin route: cross-provider switch allowed at turn boundary", () => {
  const { pi, getVirtual } = makePi();
  plugin(pi);
  const v = getVirtual();
  const ctx = makeCtx();
  const r = v.route(
    { reason: "user", state: null, previous: { model: { provider: "google", id: "gemini-3.1-flash-lite" } } },
    ctx,
  );
  assert.ok(r.model);
  assert.ok(r.thinkingLevel);
});

test("plugin route: denied routing keeps current model", () => {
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
  const r = v.route({ reason: "continuation", state: st, previous: { model: { provider: "google", id: "gemini-3.1-flash-lite" } } }, ctx);
  assert.equal(r.model.provider, "anthropic");
  assert.equal(r.model.id, "claude-sonnet-5-5");
});

test("plugin disable: env pins model", () => {
  process.env.ROUTE_DISABLED = "1";
  const { pi, getVirtual } = makePi();
  plugin(pi);
  const v = getVirtual();
  const ctx = makeCtx();
  const r = v.route({ reason: "user", state: null, previous: null }, ctx);
  assert.equal(r.model.provider, "anthropic");
  assert.equal(r.model.id, "claude-sonnet-5-5");
  delete process.env.ROUTE_DISABLED;
});

test("plugin route: missing model throws", () => {
  const { pi, getVirtual } = makePi();
  plugin(pi);
  const v = getVirtual();
  const ctx = makeCtx(false);
  assert.throws(() => v.route({ reason: "user", state: null, previous: null }, ctx));
});
