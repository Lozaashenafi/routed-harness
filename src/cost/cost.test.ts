import { test } from "node:test";
import assert from "node:assert/strict";
import { loadPolicy } from "../policy/loader.ts";
import {
  estimateSwitchCost,
  providerOf,
  isWarm,
  markWarm,
  markCold,
  newCacheState,
  preserveContext,
  compactionResetsCache,
  thinkingCompatibility,
  toolCallFormatNote,
} from "./index.ts";

const policy = loadPolicy("policy/route-policy.yaml");
const STRONG = policy.models.strong;
const CHEAP = policy.models.cheap;

test("providerOf extracts provider", () => {
  assert.equal(providerOf("anthropic/claude-sonnet-5-5"), "anthropic");
  assert.equal(providerOf("google/gemini-3.1-flash-lite"), "google");
});

test("estimate: stay cheaper when cached warm", () => {
  const est = estimateSwitchCost({
    policy,
    currentModel: STRONG,
    proposedModel: CHEAP,
    prefixTokens: 10000,
    cachedTokens: 8000,
    outputTokens: 500,
    cacheWarm: true,
  });
  assert.ok(est.stay.cost >= 0);
  assert.ok(est.switch.cost >= 0);
  assert.ok(typeof est.cacheAssumption === "string");
  assert.equal(est.cacheWarm, true);
});

test("estimate: cold cache makes stay more expensive", () => {
  const warm = estimateSwitchCost({
    policy,
    currentModel: STRONG,
    proposedModel: CHEAP,
    prefixTokens: 10000,
    cachedTokens: 8000,
    outputTokens: 500,
    cacheWarm: true,
  });
  const cold = estimateSwitchCost({
    policy,
    currentModel: STRONG,
    proposedModel: CHEAP,
    prefixTokens: 10000,
    cachedTokens: 8000,
    outputTokens: 500,
    cacheWarm: false,
  });
  assert.ok(cold.stay.cost >= warm.stay.cost);
});

test("estimate: switch cost uses write premium for anthropic target", () => {
  const est = estimateSwitchCost({
    policy,
    currentModel: CHEAP,
    proposedModel: STRONG,
    prefixTokens: 10000,
    cachedTokens: 0,
    outputTokens: 500,
    cacheWarm: true,
  });
  // anthropic write premium 2.50 > input 2.00
  assert.ok(est.switch.breakdown.cacheWriteTokens === 10000);
  assert.ok(est.switch.cost > 0);
});

test("estimate: gemini target has no cache write tokens", () => {
  const est = estimateSwitchCost({
    policy,
    currentModel: STRONG,
    proposedModel: CHEAP,
    prefixTokens: 10000,
    cachedTokens: 0,
    outputTokens: 500,
    cacheWarm: true,
  });
  assert.equal(est.switch.breakdown.cacheWriteTokens, 0);
  assert.ok(est.cacheAssumption.includes("Gemini"));
});

test("estimate: cross-provider note in assumption", () => {
  const est = estimateSwitchCost({
    policy,
    currentModel: STRONG,
    proposedModel: CHEAP,
    prefixTokens: 1000,
    cachedTokens: 0,
    outputTokens: 100,
    cacheWarm: true,
  });
  assert.ok(est.cacheAssumption.includes("cross-provider"));
});

test("cache: warm/cold/expiry", () => {
  const now = 1000;
  let e = newCacheState("anthropic", STRONG, 5000, now);
  assert.equal(isWarm(e, now), false);
  e = markWarm(e, now);
  assert.equal(isWarm(e, now), true);
  assert.equal(isWarm(e, now + 6000), false);
  const cold = markCold(e, "anthropic");
  assert.equal(cold!.warm, false);
});

test("cache: markCold respects provider filter", () => {
  const e = markWarm(newCacheState("google", CHEAP, 1000), 0);
  const out = markCold(e, "anthropic");
  assert.equal(out!.warm, true); // different provider untouched
});

test("context: preserveContext does not mutate", () => {
  const msgs = [{ role: "user", content: "hi" }];
  const before = JSON.stringify(msgs);
  const r = preserveContext(msgs);
  assert.equal(r.preserved, true);
  assert.equal(JSON.stringify(msgs), before);
});

test("context: compaction resets cache", () => {
  assert.equal(compactionResetsCache(), true);
});

test("context: thinking compat cross-provider drops", () => {
  const c = thinkingCompatibility("anthropic", "google");
  assert.equal(c.compatible, false);
  assert.ok(c.dropped.includes("thinking"));
});

test("context: thinking compat same provider", () => {
  const c = thinkingCompatibility("anthropic", "anthropic");
  assert.equal(c.compatible, true);
  assert.deepEqual(c.dropped, []);
});

test("context: tool call format note", () => {
  assert.ok(toolCallFormatNote("anthropic", "google").includes("may differ"));
  assert.ok(toolCallFormatNote("anthropic", "anthropic").includes("unchanged"));
});

test("estimate: delta = switch - stay", () => {
  const est = estimateSwitchCost({
    policy,
    currentModel: STRONG,
    proposedModel: CHEAP,
    prefixTokens: 5000,
    cachedTokens: 2000,
    outputTokens: 300,
    cacheWarm: true,
  });
  const delta = est.switch.cost - est.stay.cost;
  assert.ok(Math.abs(est.delta - delta) < 1e-12);
});
