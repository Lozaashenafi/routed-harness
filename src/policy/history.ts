// Cross-provider conversation-history compatibility.
//
// Measured rule (harness/real-provider/OBSERVED-2026-12-11.md, cases T1/T4):
// Gemini 3 rejects a request when the LATEST assistant turn consists of
// function calls that Gemini did not produce. Those calls carry no
// thoughtSignature, which Gemini requires. Older foreign tool turns are
// tolerated, so the check is on the latest assistant message only.
//
// We block the switch instead of editing history: conversation context and
// tool results are preserved exactly as Pi built them.

export interface HistoryCheck {
  allowed: boolean;
  blockedBy?: "unsigned_tool_call";
  lastAssistantProvider?: string;
  unsignedToolCalls: number;
}

function splitModel(m: string): [string, string] {
  const i = m.indexOf("/");
  if (i < 0) return ["anthropic", m];
  return [m.slice(0, i), m.slice(i + 1)];
}

interface ToolCallBlock {
  type?: string;
  thoughtSignature?: string;
}

function isToolCall(b: unknown): b is ToolCallBlock {
  return typeof b === "object" && b !== null && (b as ToolCallBlock).type === "toolCall";
}

function latestAssistant(messages: unknown): any | null {
  if (!Array.isArray(messages)) return null;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m && m.role === "assistant") return m;
  }
  return null;
}

/**
 * Check whether the current conversation may be sent to `targetModel`.
 *
 * - Claude accepts any history (measured; only Gemini constrains it).
 * - Empty history is always allowed, including the first request.
 * - A latest assistant turn with unsigned tool calls cannot go to Gemini.
 */
export function historyCompatibleWithTarget(messages: unknown, targetModel: string): HistoryCheck {
  const [targetProvider] = splitModel(targetModel);
  if (targetProvider !== "google") return { allowed: true, unsignedToolCalls: 0 };

  const last = latestAssistant(messages);
  if (!last) return { allowed: true, unsignedToolCalls: 0 };

  const content = Array.isArray(last.content) ? last.content : [];
  const calls = content.filter(isToolCall);
  const unsigned = calls.filter(
    (c) => typeof c.thoughtSignature !== "string" || c.thoughtSignature.length === 0,
  ).length;

  if (unsigned > 0) {
    return {
      allowed: false,
      blockedBy: "unsigned_tool_call",
      lastAssistantProvider: typeof last.provider === "string" ? last.provider : undefined,
      unsignedToolCalls: unsigned,
    };
  }

  return {
    allowed: true,
    lastAssistantProvider: typeof last.provider === "string" ? last.provider : undefined,
    unsignedToolCalls: 0,
  };
}
