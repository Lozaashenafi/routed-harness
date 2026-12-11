export interface UsageBreakdown {
  prefixTokens: number;
  cachedTokens: number;
  uncachedTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
}

export interface SideCost {
  model: string;
  cost: number;
  breakdown: UsageBreakdown;
}

export interface CostEstimate {
  stay: SideCost;
  switch: SideCost;
  delta: number; // switch - stay
  cacheAssumption: string;
  cacheWarm: boolean;
}

export interface CacheState {
  provider: string;
  model: string;
  warm: boolean;
  updatedAt: number;
  ttlMs: number;
}

export type Provider = "anthropic" | "google" | "openai" | "unknown";
