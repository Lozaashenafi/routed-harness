import type { CacheState } from "./types.ts";

export function providerOf(model: string): string {
  const i = model.indexOf("/");
  return i < 0 ? "unknown" : model.slice(0, i);
}

export function isWarm(entry: CacheState | null, now = Date.now()): boolean {
  if (!entry || !entry.warm) return false;
  if (now - entry.updatedAt > entry.ttlMs) return false;
  return true;
}

export function markWarm(entry: CacheState, now = Date.now()): CacheState {
  return { ...entry, warm: true, updatedAt: now };
}

export function markCold(entry: CacheState | null, provider?: string): CacheState | null {
  if (!entry) return null;
  if (provider && entry.provider !== provider) return entry;
  return { ...entry, warm: false };
}

export function newCacheState(provider: string, model: string, ttlMs: number, now = Date.now()): CacheState {
  return { provider, model, warm: false, updatedAt: now, ttlMs };
}

// Default TTLs (best-effort; Gemini retention up to 24h, Anthropic 5m default).
export const DEFAULT_TTL_MS: Record<string, number> = {
  anthropic: 5 * 60 * 1000,
  google: 24 * 60 * 60 * 1000,
};
