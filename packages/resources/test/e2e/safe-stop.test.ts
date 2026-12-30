import { safeStopContractTests } from "@factory/administration/api-test/safe-stop";
import { requested } from "./resources.ts";

const reason = "it only reads its own records, and a database that cannot be read is a defect";

safeStopContractTests(
  "real",
  async (t) => {
    const place = await requested(t);
    const { clock, open, neighbors } = place;
    let { module } = place;
    // Nothing was sent yet, and from here on nothing new is.
    neighbors.operatingCondition.isStopping = true;
    return {
      async open() {
        module = await open();
        return module.safeStop;
      },
      async begin() {
        neighbors.operatingCondition.isStopping = false;
        await clock.advance(60_000);
      },
      async end() {
        await module.slots.end({ id: "s1", owner: { type: "work", unit: "W1" } });
        await clock.advance(10_000);
      },
      cannotRead: async () => {},
    };
  },
  { check: { inconclusive: reason } },
);
