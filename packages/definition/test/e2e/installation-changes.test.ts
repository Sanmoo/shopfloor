import { installationChangesContractTests } from "@factory/administration/api-test/installation-changes";
import { definitionFor } from "./definition.ts";

installationChangesContractTests("real", async (t) => {
  const { restart } = await definitionFor(t);
  return { open: async () => (await restart()).installationChanges, owing: null };
});
