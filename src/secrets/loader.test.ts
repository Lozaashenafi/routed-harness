import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { loadSecretsFromFile, parseSecretsFile } from "./loader.ts";

test("parseSecretsFile reads KEY=VALUE lines and ignores comments", () => {
  const parsed = parseSecretsFile("# comment\nANTHROPIC_API_KEY=sk-ant-x\n\nGEMINI_API_KEY=AIza-y\n");
  assert.deepEqual(parsed, { ANTHROPIC_API_KEY: "sk-ant-x", GEMINI_API_KEY: "AIza-y" });
});

test("parseSecretsFile strips surrounding quotes", () => {
  const parsed = parseSecretsFile('ANTHROPIC_API_KEY="sk-ant-z"');
  assert.equal(parsed.ANTHROPIC_API_KEY, "sk-ant-z");
});

test("loadSecretsFromFile fills process.env from a 0600 file", () => {
  const dir = mkdtempSync(join(process.cwd(), "tmpsec-"));
  const path = join(dir, "agent.env");
  writeFileSync(path, "ANTHROPIC_API_KEY=sk-ant-loaded\nGEMINI_API_KEY=AIza-loaded\n");
  chmodSync(path, 0o600);
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.GEMINI_API_KEY;
  const result = loadSecretsFromFile(path);
  assert.deepEqual(result.loaded.sort(), ["ANTHROPIC_API_KEY", "GEMINI_API_KEY"].sort());
  assert.equal(process.env.ANTHROPIC_API_KEY, "sk-ant-loaded");
  assert.equal(process.env.GEMINI_API_KEY, "AIza-loaded");
});

test("loadSecretsFromFile refuses a world-readable file", () => {
  const dir = mkdtempSync(join(process.cwd(), "tmpsec-"));
  const path = join(dir, "agent.env");
  writeFileSync(path, "ANTHROPIC_API_KEY=sk-ant-leak\n");
  chmodSync(path, 0o644);
  delete process.env.ANTHROPIC_API_KEY;
  const result = loadSecretsFromFile(path);
  assert.ok(result.error, "a world-readable secrets file must be rejected");
  assert.equal(process.env.ANTHROPIC_API_KEY, undefined);
});

test("loadSecretsFromFile does not overwrite an existing env value", () => {
  const dir = mkdtempSync(join(process.cwd(), "tmpsec-"));
  const path = join(dir, "agent.env");
  writeFileSync(path, "ANTHROPIC_API_KEY=from-file\n");
  chmodSync(path, 0o600);
  process.env.ANTHROPIC_API_KEY = "from-env";
  const result = loadSecretsFromFile(path);
  assert.deepEqual(result.skipped, ["ANTHROPIC_API_KEY"]);
  assert.equal(process.env.ANTHROPIC_API_KEY, "from-env");
});

test("loadSecretsFromFile ignores keys outside the allowlist", () => {
  const dir = mkdtempSync(join(process.cwd(), "tmpsec-"));
  const path = join(dir, "agent.env");
  writeFileSync(path, "OTHER_SECRET=value\n");
  chmodSync(path, 0o600);
  const result = loadSecretsFromFile(path);
  assert.deepEqual(result.loaded, []);
  assert.equal(process.env.OTHER_SECRET, undefined);
});
