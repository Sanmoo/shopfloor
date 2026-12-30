import { installationChangesContractTests } from "@factory/administration/api-test/installation-changes";
import { engineeringFor } from "./engineering.ts";

installationChangesContractTests("real", async (t) => {
  const { restart } = await engineeringFor(t);
  return { open: async () => (await restart()).installationChanges, owing: null };
});
