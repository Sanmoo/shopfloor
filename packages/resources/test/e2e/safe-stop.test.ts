import { safeStopContractTests } from "@factory/administration/api-test/safe-stop";
import { expect, test } from "vitest";
import { obtaining, requested, withSlot } from "./resources.ts";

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

test("a machine whose files a fall lost, and that nobody asks for again, does not hold the stop", async (t) => {
  const { module, open, clock, world, neighbors } = await withSlot(t);
  world.bootSeconds = 5;
  await module.images.obtain(obtaining);
  await clock.advance(4000);
  const { safeStop } = await open();
  await clock.advance(2000);
  neighbors.operatingCondition.isStopping = true;
  expect((await safeStop.check()).kind).toBe("pending");
  await clock.advance(70_000);
  expect(await safeStop.check()).toEqual({ kind: "confirmed" });
  expect(world.instances.get("i-1")!.state).toBe("deleted");
});
