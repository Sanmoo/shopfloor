import {
  sandboxPreservationContractTests,
  sandboxPreservationStandIn,
} from "../../api-test/sandbox-preservation.ts";
import { offered } from "./resources.ts";

sandboxPreservationContractTests("stand-in", async () => {
  const preservation = sandboxPreservationStandIn();
  const resource = "S1";
  let isUsed = true;
  return {
    open: async () => preservation,
    resource,
    releaseUse: async () => void (isUsed = false),
    isRunning: async () => isUsed || !preservation.released.has(resource),
  };
});

sandboxPreservationContractTests("real", async (t) => {
  const { world, clock, resource, open, ...place } = await offered(t);
  let { module } = place;
  return {
    open: async () => (module = await open()).sandboxPreservation,
    resource,
    async releaseUse() {
      await module.sandboxes.releaseUse({ resource });
    },
    async isRunning() {
      await clock.advance(0);
      return world.instances.get("i-1")!.state === "running";
    },
  };
});
