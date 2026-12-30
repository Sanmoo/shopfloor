import { slotChangesContractTests, slotChangesStandIn } from "../../api-test/slot-changes.ts";

slotChangesContractTests("stand-in", async () => {
  const slotChanges = slotChangesStandIn();
  let isWaiting = false;
  return {
    slotChanges,
    wait: async () => void (isWaiting = true),
    requests: async () => (isWaiting ? slotChanges.told : 0),
  };
});
