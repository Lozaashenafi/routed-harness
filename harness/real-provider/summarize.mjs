// Print one line per message_end in a `pi --mode json` transcript: who answered,
// with what usage, and whether it carried tool calls or an error.
// Usage: node summarize.mjs <transcript.jsonl> [...more]
import { readFileSync } from "node:fs";

for (const path of process.argv.slice(2)) {
  console.log(`### ${path}`);
  const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
  for (const line of lines) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.type !== "message_end") continue;
    const m = event.message ?? {};
    if (m.role !== "assistant") continue;
    console.log(
      `${m.provider}/${m.model} stop=${m.stopReason} ` +
        `input=${m.usage?.input} cacheRead=${m.usage?.cacheRead} ` +
        `cacheWrite=${m.usage?.cacheWrite} output=${m.usage?.output} ` +
        `$=${m.usage?.cost?.total}`,
    );
    for (const part of Array.isArray(m.content) ? m.content : []) {
      if (part.type === "toolCall" || part.type === "tool_use" || part.type === "tool-call") {
        console.log(`  toolCall ${part.toolName ?? part.name}`);
      } else if (part.type === "text" && part.text) {
        console.log(`  text ${JSON.stringify(part.text.slice(0, 200))}`);
      }
    }
    if (m.errorMessage) console.log(`  ERROR ${String(m.errorMessage).slice(0, 400)}`);
  }
}
