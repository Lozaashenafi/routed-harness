// Real cross-provider switch test (item 4a-real).
//
// One virtual model: the first request of a run goes to config A (Claude
// Sonnet 5.5), every later request goes to config B (Gemini 3.1 Flash-Lite).
// That is the shape the routing plugin will use, reduced to one line.
//
// Provider ids and thinking levels are env-overridable because they are only
// confirmed by `pi --list-models` once credentials exist.
import { appendFileSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const A = {
  provider: process.env.SWITCH_A_PROVIDER ?? "anthropic",
  id: process.env.SWITCH_A_MODEL ?? "claude-sonnet-5-5",
  thinking: process.env.SWITCH_A_THINKING ?? "medium",
};
const B = {
  provider: process.env.SWITCH_B_PROVIDER ?? "google",
  id: process.env.SWITCH_B_MODEL ?? "gemini-3.1-flash-lite",
  thinking: process.env.SWITCH_B_THINKING ?? "off",
};

export default function (pi: ExtensionAPI) {
  // Set SWITCH_PAYLOAD_LOG to a path to dump the provider's serialized request.
  // Only used by the switch investigation; contents are prompt text, never keys.
  const payloadLog = process.env.SWITCH_PAYLOAD_LOG;
  if (payloadLog) {
    pi.on("before_provider_request", (event) => {
      appendFileSync(payloadLog, JSON.stringify(event.payload) + "\n");
    });
  }

  pi.registerVirtualModel({
    provider: "switch",
    id: "auto",
    name: "Switch A to B",
    thinkingLevels: ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
    route(request, ctx) {
      const target = request.reason === "user" ? A : B;
      const model = ctx.modelRegistry.find(target.provider, target.id);
      if (!model) throw new Error(`switch: no model ${target.provider}/${target.id}`);
      console.error(
        `[switch] reason=${request.reason} -> ${target.provider}/${target.id}` +
          ` thinking=${target.thinking}` +
          (request.previous
            ? ` previous=${request.previous.model.provider}/${request.previous.model.id}` +
              (request.previous.thinkingLevel ? `:${request.previous.thinkingLevel}` : "")
            : ""),
      );
      return {
        model,
        thinkingLevel: target.thinking as Parameters<
          NonNullable<Parameters<ExtensionAPI["registerVirtualModel"]>[0]["route"]>
        >[0]["thinkingLevel"],
      };
    },
  });
}
