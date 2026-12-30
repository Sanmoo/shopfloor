import { candidateValidationContractTests } from "@factory/definition/api-test/candidate-validation";
import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import type { Offer, Profile } from "@factory/definition/api/types";
import { resourcesFor } from "./resources.ts";

const definition = sampleDefinition();
const { version: candidate } = definition;
const profile: Profile = {
  name: "main",
  harness: "pi",
  provider: "claude-bridge",
  model: "one",
  reasoning: "high",
  credential: "login",
};
/** The queue of each agent of the sample, whose target `api` only allows `claude-bridge`. */
const offering = (provider: string): Offer => ({
  profiles: {},
  queues: { builder: [{ ...profile, provider }], "spec-reviewer": [{ ...profile, provider }] },
});

candidateValidationContractTests("real", async (t) => {
  const { clock, neighbors, open } = resourcesFor(t);
  const { definitionContent } = neighbors;
  definitionContent.keep(definition);
  const { candidateValidation: validation } = await open();
  return {
    validation,
    deadlineAt: "2026-12-28T10:01:50.000Z",
    reachDeadline: () => clock.advance(110_000),
    fits: async () => ({ candidate, offer: offering("claude-bridge") }),
    breaks: async () => ({ candidate, offer: offering("openai") }),
    async cannotRead() {
      definitionContent.damage(candidate);
      return { candidate, offer: offering("openai") };
    },
  };
});
