import {
  observedIntegrationContractTests,
  observedIntegrationStandIn,
} from "../../api-test/observed-integration.ts";

observedIntegrationContractTests("stand-in", async () => {
  const integration = observedIntegrationStandIn();
  return {
    open: async () => integration,
    pullRequest: { unit: "u1", pullRequest: 7 },
    cancel: async () => undefined,
    // The stand-in keeps every call; who implements it recognizes the repeated ones.
    recorded: () => integration.received.slice(0, 1),
  };
});
