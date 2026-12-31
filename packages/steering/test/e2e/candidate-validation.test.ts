import { candidateValidationContractTests } from "@factory/definition/api-test/candidate-validation";
import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import type { Offer } from "@factory/definition/api/types";
import { steeringFor } from "./steering.ts";

const versionOf = (digit: string) => `acme/factory-definition@${digit.repeat(40)}` as const;
const [definition, candidate] = [versionOf("2"), versionOf("3")];
const offering = (provider: string): Offer => {
  const profile = { name: "main", harness: "pi", model: "one", reasoning: "high" } as const;
  const queue = [{ ...profile, provider, credential: "login" }];
  return { profiles: {}, queues: { builder: queue, "spec-reviewer": queue } };
};

candidateValidationContractTests("real", async (t) => {
  const { clock, definitionContent, module, bind } = await steeringFor(t);
  for (const version of [definition, candidate])
    definitionContent.keep(sampleDefinition({ version }));
  bind(41, { definition, target: "shop", allowedDestinations: ["claude-bridge"] });
  return {
    validation: module().candidateValidation,
    deadlineAt: "2026-12-26T10:01:50.000Z",
    reachDeadline: () => clock.advance(110_000),
    fits: async () => ({ candidate, offer: offering("claude-bridge") }),
    breaks: async () => ({ candidate, offer: offering("openai") }),
    async cannotRead() {
      definitionContent.damage(candidate);
      return { candidate, offer: offering("claude-bridge") };
    },
  };
});
