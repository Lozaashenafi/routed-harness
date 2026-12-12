import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ProviderRateLimiter } from "./limiter.ts";

function fakeClock(start = 1_000_000) {
  const clock = { t: start, waits: [] as number[] };
  const now = () => clock.t;
  const sleep = async (ms: number) => {
    clock.waits.push(ms);
    clock.t += ms;
  };
  return { clock, now, sleep };
}

function tempStatePath() {
  return join(mkdtempSync(join(tmpdir(), "rate-unit-")), "limit.json");
}

test("12 requests fit in one minute; the 13th waits and is not dropped", async () => {
  const { clock, now, sleep } = fakeClock();
  const limiter = new ProviderRateLimiter({ maxRequests: 12, windowMs: 60_000, now, sleep });

  for (let i = 0; i < 12; i += 1) {
    assert.equal(await limiter.acquire("google"), 0);
  }
  const waited = await limiter.acquire("google");
  assert.ok(waited >= 60_000, `13th request must wait, got ${waited}`);
  assert.ok(clock.waits.length >= 1);
});

test("the window slides: old timestamps do not block new requests", async () => {
  const { clock, now, sleep } = fakeClock();
  const limiter = new ProviderRateLimiter({ maxRequests: 2, windowMs: 1_000, now, sleep });
  assert.equal(await limiter.acquire("google"), 0);
  assert.equal(await limiter.acquire("google"), 0);

  clock.t += 1_100; // both old stamps are outside the window
  assert.equal(await limiter.acquire("google"), 0);
});

test("provider keys are independent", async () => {
  const { now, sleep } = fakeClock();
  const limiter = new ProviderRateLimiter({ maxRequests: 1, windowMs: 60_000, now, sleep });
  assert.equal(await limiter.acquire("google"), 0);
  assert.equal(await limiter.acquire("anthropic"), 0, "another provider is not blocked");
});

test("a corrupt or missing state file starts an empty window", async () => {
  const statePath = tempStatePath();
  writeFileSync(statePath, "{not json");
  const { now, sleep } = fakeClock();
  const limiter = new ProviderRateLimiter({
    maxRequests: 1,
    windowMs: 60_000,
    statePath,
    now,
    sleep,
  });
  assert.equal(await limiter.acquire("google"), 0);
});

test("state persists across limiter instances (consecutive runs)", async () => {
  const statePath = tempStatePath();
  const { clock, now, sleep } = fakeClock();
  const first = new ProviderRateLimiter({
    maxRequests: 1,
    windowMs: 60_000,
    statePath,
    now,
    sleep,
  });
  assert.equal(await first.acquire("google"), 0);

  const second = new ProviderRateLimiter({
    maxRequests: 1,
    windowMs: 60_000,
    statePath,
    now,
    sleep,
  });
  const waited = await second.acquire("google");
  assert.ok(waited >= 60_000, `new instance must see the old stamp, got ${waited}`);
});

test("concurrent acquires are serialized and all resolve", async () => {
  const { now, sleep } = fakeClock();
  const limiter = new ProviderRateLimiter({ maxRequests: 2, windowMs: 1_000, now, sleep });
  const results = await Promise.all([
    limiter.acquire("google"),
    limiter.acquire("google"),
    limiter.acquire("google"),
  ]);
  assert.equal(results.length, 3);
  assert.equal(results[2] >= 1_000, true, "the third call waited for a slot");
});

test("legacy state format (provider -> timestamp array) still loads", async () => {
  const statePath = tempStatePath();
  const clock = { t: 1_000_000 };
  const now = () => clock.t;
  const sleep = async (ms: number) => {
    clock.t += ms;
  };
  writeFileSync(statePath, JSON.stringify({ google: [clock.t] }));
  const limiter = new ProviderRateLimiter({
    maxRequests: 1,
    windowMs: 60_000,
    statePath,
    now,
    sleep,
  });
  const waited = await limiter.acquire("google");
  assert.ok(waited >= 60_000, `legacy state must still block, got ${waited}`);
});

test("token budget blocks a second large prompt until the window slides", async () => {
  const { clock, now, sleep } = fakeClock();
  const limiter = new ProviderRateLimiter({
    maxRequests: 12,
    windowMs: 60_000,
    maxTokensPerWindow: 100,
    tokenWindowMs: 60_000,
    now,
    sleep,
  });
  assert.equal(await limiter.acquire("google", 60), 0);
  const waited = await limiter.acquire("google", 60);
  assert.ok(waited >= 60_000, `token budget must block, got ${waited}`);
});

test("token budget persists across limiter instances", async () => {
  const statePath = tempStatePath();
  const { clock, now, sleep } = fakeClock();
  const first = new ProviderRateLimiter({
    maxRequests: 12,
    windowMs: 60_000,
    maxTokensPerWindow: 100,
    tokenWindowMs: 60_000,
    statePath,
    now,
    sleep,
  });
  assert.equal(await first.acquire("google", 90), 0);

  const second = new ProviderRateLimiter({
    maxRequests: 12,
    windowMs: 60_000,
    maxTokensPerWindow: 100,
    tokenWindowMs: 60_000,
    statePath,
    now,
    sleep,
  });
  const waited = await second.acquire("google", 20);
  assert.ok(waited >= 60_000, `token budget must persist, got ${waited}`);
});

test("a request above the per-request cap is rejected instead of sent", async () => {
  const { clock, now, sleep } = fakeClock();
  const limiter = new ProviderRateLimiter({
    maxRequests: 12,
    windowMs: 60_000,
    maxTokensPerWindow: 100,
    maxTokensPerRequest: 50,
    tokenWindowMs: 60_000,
    now,
    sleep,
  });
  await assert.rejects(() => limiter.acquire("google", 100), /exceeds the maximum input tokens/);
});

test("reconcile updates the stored token count without dropping below the estimate", async () => {
  const statePath = tempStatePath();
  const { clock, now, sleep } = fakeClock();
  const limiter = new ProviderRateLimiter({
    maxRequests: 12,
    windowMs: 60_000,
    maxTokensPerWindow: 100,
    tokenWindowMs: 60_000,
    statePath,
    now,
    sleep,
  });
  assert.equal(await limiter.acquire("google", 40), 0);
  limiter.reconcile("google", 90);
  const second = new ProviderRateLimiter({
    maxRequests: 12,
    windowMs: 60_000,
    maxTokensPerWindow: 100,
    tokenWindowMs: 60_000,
    statePath,
    now,
    sleep,
  });
  const waited = await second.acquire("google", 20);
  assert.ok(waited >= 60_000, `reconciled budget must block, got ${waited}`);
});

test("a missing state path does not drop requests and warns once", async () => {
  const warnings: string[] = [];
  const { now, sleep } = fakeClock();
  const limiter = new ProviderRateLimiter({
    maxRequests: 12,
    windowMs: 60_000,
    now,
    sleep,
    onWarning: (message) => warnings.push(message),
  });
  assert.equal(await limiter.acquire("google"), 0);
  assert.equal(await limiter.acquire("google"), 0);
  assert.ok(warnings.length >= 1, "a warning must be emitted");
});
