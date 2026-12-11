import type { PolicyConfig } from "../policy/types.ts";
import type { CostEstimate, SideCost, UsageBreakdown } from "./types.ts";
import { providerOf } from "./cache.ts";

function price(policy: PolicyConfig, model: string, field: keyof PolicyConfig["prices"][string]): number {
  const row = policy.prices[model];
  if (!row) return 0;
  const v = row[field as keyof typeof row];
  return typeof v === "number" ? v : 0;
}

function per1M(policy: PolicyConfig, model: string, field: any): number {
  return price(policy, model, field);
}

function anthropic(model: string): boolean {
  return model.startsWith("anthropic/");
}
function google(model: string): boolean {
  return model.startsWith("google/");
}

export interface EstimateInput {
  policy: PolicyConfig;
  currentModel: string;
  proposedModel: string;
  prefixTokens: number;
  cachedTokens: number; // estimated cached on current provider
  outputTokens: number;
  cacheWarm: boolean;
}

export function estimateSwitchCost(input: EstimateInput): CostEstimate {
  const { policy, currentModel, proposedModel, prefixTokens, cachedTokens, outputTokens, cacheWarm } = input;

  const effectiveCached = cacheWarm ? Math.min(cachedTokens, prefixTokens) : 0;
  const uncachedStay = Math.max(0, prefixTokens - effectiveCached);

  // Stay: current model, cached portion at cache_read, rest at input.
  const stayBreakdown: UsageBreakdown = {
    prefixTokens,
    cachedTokens: effectiveCached,
    uncachedTokens: uncachedStay,
    cacheWriteTokens: 0,
    outputTokens,
  };
  const stayCost =
    (effectiveCached / 1e6) * per1M(policy, currentModel, "cache_read") +
    (uncachedStay / 1e6) * per1M(policy, currentModel, "input") +
    (outputTokens / 1e6) * per1M(policy, currentModel, "output");

  // Switch: proposed model has no cache of this prefix -> full prefix billed as write/input.
  let switchPrefixCost = 0;
  let cacheWriteTokens = prefixTokens;
  let assumption = "";
  if (anthropic(proposedModel)) {
    const w = per1M(policy, proposedModel, "cache_write_5m");
    const use = w > 0 ? w : per1M(policy, proposedModel, "input") * 1.25;
    switchPrefixCost = (prefixTokens / 1e6) * use;
    assumption = "Anthropic: prefix billed as 5m cache write (1.25x) on proposed model";
  } else if (google(proposedModel)) {
    switchPrefixCost = (prefixTokens / 1e6) * per1M(policy, proposedModel, "input");
    cacheWriteTokens = 0;
    assumption = "Gemini: no write premium; prefix billed at full input on miss";
  } else {
    switchPrefixCost = (prefixTokens / 1e6) * per1M(policy, proposedModel, "input");
    assumption = "unknown provider: billed at input rate";
  }

  const switchBreakdown: UsageBreakdown = {
    prefixTokens,
    cachedTokens: 0,
    uncachedTokens: prefixTokens,
    cacheWriteTokens,
    outputTokens,
  };
  const switchCost =
    switchPrefixCost + (outputTokens / 1e6) * per1M(policy, proposedModel, "output");

  // Cross-provider note.
  if (providerOf(currentModel) !== providerOf(proposedModel)) {
    assumption += " (cross-provider: zero cache reuse)";
  }

  return {
    stay: { model: currentModel, cost: stayCost, breakdown: stayBreakdown },
    switch: { model: proposedModel, cost: switchCost, breakdown: switchBreakdown },
    delta: switchCost - stayCost,
    cacheAssumption: assumption,
    cacheWarm,
  };
}
