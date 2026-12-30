import { configurationValidationContractTests } from "@factory/administration/api-test/configuration-validation";
import type { DefinitionVersion } from "../../src/api/types.ts";
import { changed, example } from "../domain/example.ts";
import { definitionFor } from "./definition.ts";

const applied: DefinitionVersion = `acme/factory-definition@${"1".repeat(40)}`;
const bound: DefinitionVersion = `acme/factory-definition@${"2".repeat(40)}`;
const current = { references: ["github-app.pem"], sandboxProviders: [] };
const reserving = (reference: string) => ({
  candidate: { ...current, references: [...current.references, reference] },
  current,
});

configurationValidationContractTests("real", async (t) => {
  const { module, restart, keep, apply, damage, neighbors } = await definitionFor(t);
  await keep(applied, example);
  await apply(applied);
  await keep(bound, changed("factory.yaml", "credential: logs-mcp", "credential: old-key"));
  neighbors.liveBindings.steering.bind("acme/app#41 (w1)", bound);
  return {
    validation: { validate: (request) => module().configurationValidation.validate(request) },
    whileUnchanged: (work) => neighbors.configurationHold.whileUnchanged(work),
    fits: async () => reserving("another-key"),
    breaks: async () => reserving("old-key"),
    async cannotRead() {
      await damage(bound, "factory.yaml");
      await restart();
      return reserving("another-key");
    },
  };
});
