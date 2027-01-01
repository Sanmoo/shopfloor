import {
  failureMoments,
  steeringFailuresContractTests,
  steeringFailuresStandIn,
} from "../../api-test/steering-failures.ts";

steeringFailuresContractTests("stand-in", async () => {
  const failures = steeringFailuresStandIn();
  return {
    open: async () => failures,
    reach: async (moment) => void (failures.kept = { ...failures.kept, ...failureMoments[moment] }),
  };
});
