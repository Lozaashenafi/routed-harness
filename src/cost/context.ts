// Context integrity helpers. We never rewrite conversation history here.

export interface ContextPreservationResult {
  preserved: boolean;
  reason: string;
}

export function preserveContext(messages: unknown[]): ContextPreservationResult {
  // We do not mutate or rewrite; just assert input is an array.
  if (!Array.isArray(messages)) {
    return { preserved: false, reason: "messages is not an array" };
  }
  return { preserved: true, reason: "history left untouched" };
}

export function compactionResetsCache(): boolean {
  return true;
}

export interface ThinkingCompat {
  compatible: boolean;
  dropped: string[];
  note: string;
}

export function thinkingCompatibility(fromProvider: string, toProvider: string): ThinkingCompat {
  if (fromProvider === toProvider) {
    return { compatible: true, dropped: [], note: "same provider; thinking preserved" };
  }
  // Cross-provider: reasoning blocks are provider-specific and may be dropped.
  return {
    compatible: false,
    dropped: ["thinking", "reasoning_content"],
    note: `${fromProvider}->${toProvider}: provider-specific reasoning blocks may be dropped by Pi`,
  };
}

export function toolCallFormatNote(fromProvider: string, toProvider: string): string {
  if (fromProvider === toProvider) return "same provider; tool-call format unchanged";
  return `${fromProvider}->${toProvider}: tool-call argument serialization may differ; Pi normalizes`;
}
