import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parse as yamlParse } from "yaml";
import { loadPolicy, validatePolicy, PolicyConfigError } from "./loader.ts";

const VALID_YAML = `
models:
  strong: anthropic/claude-sonnet-5-5
  cheap: google/gemini-3.1-flash-lite
floors:
  paths: [payments/, auth/]
ceiling_usd: 2.00
step_down_clean_turns: 2
step_up_same_region_edits: 3
latency_gate:
  p50_ms: 12000
  p95_ms: 35000
prices:
  anthropic/claude-sonnet-5-5:
    input: 2.00
    cache_write_5m: 2.50
    cache_read: 0.10
    output: 10.00
  google/gemini-3.1-flash-lite:
    input: 0.25
    cache_write: 0.00
    cache_read: 0.03
    output: 1.50
transitions:
  google/gemini-3.1-flash-lite:
    anthropic/claude-sonnet-5-5: [user, continuation, retry, direct]
  anthropic/claude-sonnet-5-5:
    google/gemini-3.1-flash-lite: [user]
`;

function tmpFile(content: string): string {
  const dir = mkdtempSync(join(tmpdir(), "pol-"));
  const p = join(dir, "route-policy.yaml");
  writeFileSync(p, content);
  return p;
}

test("loadPolicy: real project config loads", () => {
  const cfg = loadPolicy("policy/route-policy.yaml");
  assert.equal(cfg.models.strong, "anthropic/claude-sonnet-5-5");
  assert.equal(cfg.models.cheap, "google/gemini-3.1-flash-lite");
  assert.deepEqual(cfg.floors.paths, ["payments/", "auth/"]);
  assert.equal(cfg.ceiling_usd, 2.0);
});

test("loadPolicy: valid yaml loads", () => {
  const p = tmpFile(VALID_YAML);
  const cfg = loadPolicy(p);
  assert.equal(cfg.step_down_clean_turns, 2);
  assert.equal(cfg.step_up_same_region_edits, 3);
  rmSync(p, { force: true });
});

test("loadPolicy: missing file throws", () => {
  assert.throws(() => loadPolicy("/no/such/file.yaml"), PolicyConfigError);
});

test("loadPolicy: invalid yaml throws", () => {
  const p = tmpFile(":\n  - bad");
  assert.throws(() => loadPolicy(p), PolicyConfigError);
  rmSync(p, { force: true });
});

test("validatePolicy: missing required field", () => {
  const raw = { models: { strong: "a", cheap: "b" } };
  assert.throws(() => validatePolicy(raw), PolicyConfigError);
});

test("validatePolicy: ceiling must be > 0", () => {
  const raw = yamlParse(VALID_YAML);
  raw.ceiling_usd = 0;
  assert.throws(() => validatePolicy(raw), PolicyConfigError);
});

test("validatePolicy: strong and cheap must differ", () => {
  const raw = yamlParse(VALID_YAML);
  raw.models.cheap = raw.models.strong;
  assert.throws(() => validatePolicy(raw), PolicyConfigError);
});

test("validatePolicy: negative threshold rejected", () => {
  const raw = yamlParse(VALID_YAML);
  raw.step_down_clean_turns = -1;
  assert.throws(() => validatePolicy(raw), PolicyConfigError);
});

test("validatePolicy: latency p50 > p95 rejected", () => {
  const raw = yamlParse(VALID_YAML);
  raw.latency_gate.p50_ms = 40000;
  assert.throws(() => validatePolicy(raw), PolicyConfigError);
});

test("validatePolicy: prices must be non-negative", () => {
  const raw = yamlParse(VALID_YAML);
  raw.prices["anthropic/claude-sonnet-5-5"].input = -1;
  assert.throws(() => validatePolicy(raw), PolicyConfigError);
});

test("validatePolicy: non-object rejected", () => {
  assert.throws(() => validatePolicy("nope"), PolicyConfigError);
  assert.throws(() => validatePolicy(null), PolicyConfigError);
});
