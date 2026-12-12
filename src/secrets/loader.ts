// Load provider API keys from a 0600 file inside the container.
//
// Keys never travel through process arguments or `docker exec -e`. routed_pi.py
// uploads a 0600 file containing them; this module reads it at extension load
// and fills `process.env` for any key that is not already present. Values are
// never logged.

import { readFileSync, statSync } from "node:fs";

export const SECRET_KEYS = ["ANTHROPIC_API_KEY", "GEMINI_API_KEY"] as const;

export interface LoadSecretsResult {
  loaded: string[];
  skipped: string[];
  error?: string;
}

export function parseSecretsFile(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key) result[key] = value;
  }
  return result;
}

export function loadSecretsFromFile(
  path: string | undefined,
  allowedKeys: readonly string[] = SECRET_KEYS,
): LoadSecretsResult {
  const result: LoadSecretsResult = { loaded: [], skipped: [] };
  if (!path) {
    result.error = "no secrets path";
    return result;
  }
  let content: string;
  try {
    content = readFileSync(path, "utf8");
  } catch (err) {
    result.error = `could not read secrets file ${path}: ${(err as Error)?.message ?? err}`;
    return result;
  }
  let mode: number | undefined;
  try {
    mode = statSync(path).mode & 0o777;
  } catch {
    mode = undefined;
  }
  if (mode !== undefined && (mode & 0o077) !== 0) {
    result.error = `secrets file ${path} is not mode 0600 (got ${mode.toString(8)})`;
    return result;
  }

  const parsed = parseSecretsFile(content);
  const allowed = new Set(allowedKeys);
  for (const [key, value] of Object.entries(parsed)) {
    if (!allowed.has(key)) continue;
    if (!value) continue;
    if (process.env[key]) {
      result.skipped.push(key);
      continue;
    }
    process.env[key] = value;
    result.loaded.push(key);
  }
  return result;
}
