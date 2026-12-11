import { readFileSync } from "node:fs";
import { parse as parseYaml } from "yaml";
import type { PolicyConfig, PriceRow } from "./types.ts";
import { PolicyConfigError } from "./types.ts";
export { PolicyConfigError } from "./types.ts";

const REQUIRED_TOP = [
  "models",
  "floors",
  "ceiling_usd",
  "step_down_clean_turns",
  "step_up_same_region_edits",
  "latency_gate",
  "prices",
  "transitions",
] as const;

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function num(v: unknown, path: string, errors: string[]): number | undefined {
  if (typeof v !== "number" || !Number.isFinite(v)) {
    errors.push(`${path} must be a finite number`);
    return undefined;
  }
  return v;
}

function nonNeg(v: unknown, path: string, errors: string[]): number | undefined {
  const n = num(v, path, errors);
  if (n !== undefined && n < 0) errors.push(`${path} must be >= 0`);
  return n;
}

function pos(v: unknown, path: string, errors: string[]): number | undefined {
  const n = num(v, path, errors);
  if (n !== undefined && n <= 0) errors.push(`${path} must be > 0`);
  return n;
}

function str(v: unknown, path: string, errors: string[]): string | undefined {
  if (typeof v !== "string" || v.trim() === "") {
    errors.push(`${path} must be a non-empty string`);
    return undefined;
  }
  return v;
}

export function validatePolicy(raw: unknown): PolicyConfig {
  const errors: string[] = [];

  if (!isObject(raw)) {
    throw new PolicyConfigError("policy config must be a YAML object");
  }

  for (const k of REQUIRED_TOP) {
    if (!(k in raw)) errors.push(`missing required field: ${k}`);
  }

  // engine (optional)
  let engine: "rule" | "scorer" | undefined;
  if (raw.engine !== undefined) {
    if (raw.engine !== "rule" && raw.engine !== "scorer") {
      errors.push("engine must be 'rule' or 'scorer'");
    } else {
      engine = raw.engine as "rule" | "scorer";
    }
  }

  // models
  let strong = "";
  let cheap = "";
  if (isObject(raw.models)) {
    const s = str(raw.models.strong, "models.strong", errors);
    const c = str(raw.models.cheap, "models.cheap", errors);
    if (s) strong = s;
    if (c) cheap = c;
    if (s && c && s === c) errors.push("models.strong and models.cheap must differ");
  } else if (raw.models !== undefined) {
    errors.push("models must be an object");
  }

  // floors
  let floorPaths: string[] = [];
  if (isObject(raw.floors)) {
    if (Array.isArray(raw.floors.paths)) {
      const arr = raw.floors.paths;
      const out: string[] = [];
      arr.forEach((p, i) => {
        const s = str(p, `floors.paths[${i}]`, errors);
        if (s) out.push(s);
      });
      floorPaths = out;
    } else {
      errors.push("floors.paths must be an array of strings");
    }
  } else if (raw.floors !== undefined) {
    errors.push("floors must be an object");
  }

  // ceiling
  const ceiling = pos(raw.ceiling_usd, "ceiling_usd", errors);

  // thresholds
  const stepDown = nonNeg(raw.step_down_clean_turns, "step_down_clean_turns", errors);
  const stepUp = nonNeg(raw.step_up_same_region_edits, "step_up_same_region_edits", errors);

  // latency gate
  let p50 = 0;
  let p95 = 0;
  if (isObject(raw.latency_gate)) {
    const a = nonNeg(raw.latency_gate.p50_ms, "latency_gate.p50_ms", errors);
    const b = nonNeg(raw.latency_gate.p95_ms, "latency_gate.p95_ms", errors);
    if (a !== undefined) p50 = a;
    if (b !== undefined) p95 = b;
    if (a !== undefined && b !== undefined && a > b) {
      errors.push("latency_gate.p50_ms must be <= latency_gate.p95_ms");
    }
  } else if (raw.latency_gate !== undefined) {
    errors.push("latency_gate must be an object");
  }

  // prices
  const prices: Record<string, PriceRow> = {};
  if (isObject(raw.prices)) {
    for (const [model, row] of Object.entries(raw.prices)) {
      if (!isObject(row)) {
        errors.push(`prices.${model} must be an object`);
        continue;
      }
      const r = row as Record<string, unknown>;
      const input = nonNeg(r.input, `prices.${model}.input`, errors);
      const cacheRead = nonNeg(r.cache_read, `prices.${model}.cache_read`, errors);
      const output = nonNeg(r.output, `prices.${model}.output`, errors);
      if (input === undefined || cacheRead === undefined || output === undefined) continue;
      const pr: PriceRow = { input, cache_read: cacheRead, output };
      if (r.cache_write_5m !== undefined) {
        const v = nonNeg(r.cache_write_5m, `prices.${model}.cache_write_5m`, errors);
        if (v !== undefined) pr.cache_write_5m = v;
      }
      if (r.cache_write_1h !== undefined) {
        const v = nonNeg(r.cache_write_1h, `prices.${model}.cache_write_1h`, errors);
        if (v !== undefined) pr.cache_write_1h = v;
      }
      if (r.cache_write !== undefined) {
        const v = nonNeg(r.cache_write, `prices.${model}.cache_write`, errors);
        if (v !== undefined) pr.cache_write = v;
      }
      prices[model] = pr;
    }
  } else if (raw.prices !== undefined) {
    errors.push("prices must be an object");
  }

  // transitions
  const transitions: Record<string, Record<string, string[]>> = {};
  if (isObject(raw.transitions)) {
    for (const [from, tos] of Object.entries(raw.transitions)) {
      if (!isObject(tos)) {
        errors.push(`transitions.${from} must be an object`);
        continue;
      }
      const inner: Record<string, string[]> = {};
      for (const [to, reasons] of Object.entries(tos)) {
        if (!Array.isArray(reasons) || !reasons.every((x) => typeof x === "string")) {
          errors.push(`transitions.${from}.${to} must be an array of strings`);
          continue;
        }
        inner[to] = reasons as string[];
      }
      transitions[from] = inner;
    }
  } else if (raw.transitions !== undefined) {
    errors.push("transitions must be an object");
  }

  if (errors.length > 0) {
    throw new PolicyConfigError(errors.join("; "));
  }

  return {
    engine,
    models: { strong, cheap },
    floors: { paths: floorPaths },
    ceiling_usd: ceiling as number,
    step_down_clean_turns: stepDown as number,
    step_up_same_region_edits: stepUp as number,
    latency_gate: { p50_ms: p50, p95_ms: p95 },
    prices,
    transitions,
  };
}

export function loadPolicy(path: string): PolicyConfig {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (e) {
    throw new PolicyConfigError(`cannot read policy file ${path}: ${(e as Error).message}`);
  }
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (e) {
    throw new PolicyConfigError(`invalid YAML in ${path}: ${(e as Error).message}`);
  }
  return validatePolicy(raw);
}
