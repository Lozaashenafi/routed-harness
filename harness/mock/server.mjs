// Mock provider for observing what Pi actually sends.
// No API key, no network. Logs every request's model field to requests.jsonl.
import { createServer } from "node:http";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const OUT = process.env.MOCK_LOG ?? "/work/harness/mock/out/requests.jsonl";
mkdirSync(dirname(OUT), { recursive: true });

let n = 0;
const log = (rec) => appendFileSync(OUT, JSON.stringify(rec) + "\n");

const sse = (res, obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);

const chunk = (model, delta, finish = null, usage = undefined) => ({
  id: "chatcmpl-mock",
  object: "chat.completion.chunk",
  created: 0,
  model,
  choices: [{ index: 0, delta, finish_reason: finish }],
  ...(usage ? { usage } : {}),
});

const USAGE = {
  prompt_tokens: 1200,
  completion_tokens: 40,
  total_tokens: 1240,
  prompt_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
};

createServer((req, res) => {
  if (req.method !== "POST") {
    res.writeHead(404).end();
    return;
  }
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    n += 1;
    let parsed = {};
    try {
      parsed = JSON.parse(body);
    } catch {
      /* keep empty */
    }
    const model = parsed.model ?? "(none)";
    const messages = Array.isArray(parsed.messages) ? parsed.messages : [];
    const sawToolResult = messages.some((m) => m.role === "tool");
    const toolNames = messages
      .flatMap((m) => (Array.isArray(m.tool_calls) ? m.tool_calls : []))
      .map((t) => t?.function?.name)
      .filter(Boolean);

    log({
      seq: n,
      at: new Date().toISOString(),
      path: req.url,
      model,
      stream: parsed.stream === true,
      message_roles: messages.map((m) => m.role),
      saw_tool_result: sawToolResult,
      prior_tool_calls: toolNames,
      tools_offered: Array.isArray(parsed.tools)
        ? parsed.tools.map((t) => t?.function?.name).filter(Boolean)
        : [],
    });

    // First request: ask for a tool call. After a tool result: finish with text.
    const wantTool = !sawToolResult;
    const deltas = wantTool
      ? [
          { role: "assistant", content: "" },
          {
            tool_calls: [
              {
                index: 0,
                id: "call_mock_1",
                type: "function",
                function: { name: "bash", arguments: '{"command":"echo mock"}' },
              },
            ],
          },
        ]
      : [{ role: "assistant", content: `mock reply ${n}` }];

    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    for (const d of deltas) sse(res, chunk(model, d));
    sse(res, chunk(model, {}, wantTool ? "tool_calls" : "stop", USAGE));
    res.write("data: [DONE]\n\n");
    res.end();
  });
}).listen(9931, "127.0.0.1", () => console.log("mock listening on 9931"));
