import {
  installationChangesContractTests,
  installationChangesStandIn,
} from "../../api-test/installation-changes.ts";

installationChangesContractTests("stand-in", async () => {
  const changes = installationChangesStandIn();
  return {
    open: async () => changes,
    owing: {
      change: async () => {},
      owed: async () => (changes.told > 0 ? ["to read again"] : []),
    },
  };
});
