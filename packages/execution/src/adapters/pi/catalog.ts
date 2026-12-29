import type { Api, Model } from "@earendil-works/pi-ai";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";
import { ANTHROPIC_MODELS } from "@earendil-works/pi-ai/providers/anthropic.models";
import type { ModelCatalog } from "../../application/agent-port.ts";

const supports = (provider: string) => provider === "claude-bridge";

/** The bridge offers the models of Anthropic, without the ids that end in a date. */
export function modelOf(provider: string, id: string): Model<Api> | undefined {
  if (!supports(provider) || /-\d{8}$/.test(id)) return undefined;
  return Object.values<Model<Api>>(ANTHROPIC_MODELS).find((model) => model.id === id);
}

export const modelCatalog: ModelCatalog = {
  supports,
  find({ provider, model: id }) {
    const model = modelOf(provider, id);
    if (model === undefined) return null;
    const { input, output, cacheRead, cacheWrite } = model.cost;
    return {
      provider,
      id,
      reasoning: getSupportedThinkingLevels(model),
      priced: input + output + cacheRead + cacheWrite > 0,
    };
  },
};
