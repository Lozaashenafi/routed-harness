// Registers two independent providers plus virtual models that switch
// mid-turn, so we can observe whether the switch reaches the wire.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const model = (id: string, name: string) => ({
  type: "chat" as const,
  id,
  name,
  reasoning: false,
  input: ["text"] as ("text" | "image")[],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 128000,
  maxTokens: 4096,
});

export default function (pi: ExtensionAPI) {
  pi.registerProvider("mocka", {
    name: "Mock A",
    baseUrl: "http://127.0.0.1:9931/a/v1",
    apiKey: "mock",
    api: "openai-completions",
    models: [model("mock-small", "Mock Small"), model("mock-large", "Mock Large")],
  });

  pi.registerProvider("mockb", {
    name: "Mock B",
    baseUrl: "http://127.0.0.1:9931/b/v1",
    apiKey: "mock",
    api: "openai-completions",
    models: [model("mock-large", "Mock Large")],
  });

  const make = (id: string, name: string, first: [string, string], next: [string, string]) =>
    pi.registerVirtualModel({
      provider: "mock",
      id,
      name,
      thinkingLevels: ["off"],
      route(request, ctx) {
        const [p, m] = request.reason === "user" ? first : next;
        const chosen = ctx.modelRegistry.find(p, m);
        if (!chosen) throw new Error(`missing ${p}/${m}`);
        console.error(
          `[mock-router] ${id} reason=${request.reason} -> ${p}/${m}` +
            (request.previous
              ? ` previous=${request.previous.model.provider}/${request.previous.model.id}`
              : ""),
        );
        return { model: chosen, thinkingLevel: "off" };
      },
    });

  // Cross-provider: mocka -> mockb
  make("auto", "Mock Auto", ["mocka", "mock-small"], ["mockb", "mock-large"]);
  // Same-provider: mocka/small -> mocka/large
  make("auto-same", "Mock Auto Same", ["mocka", "mock-small"], ["mocka", "mock-large"]);
}
