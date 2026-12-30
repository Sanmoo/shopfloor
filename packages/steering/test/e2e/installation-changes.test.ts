import { installationChangesContractTests } from "@factory/administration/api-test/installation-changes";
import { steeringFor } from "./steering.ts";

installationChangesContractTests("real", async (t) => {
  const { restart } = await steeringFor(t);
  return { open: async () => (await restart()).installationChanges, owing: null };
});
