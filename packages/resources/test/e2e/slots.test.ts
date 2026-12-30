import { expect, test, vi } from "vitest";
import { slotsContractTests, slotsStandIn } from "../../api-test/slots.ts";
import { resourcesIn } from "../../src/adapters/records.ts";
import { lizard } from "../neighbors.ts";
import { resourcesFor } from "./resources.ts";

slotsContractTests("stand-in", async () => {
  const slots = slotsStandIn(1);
  return {
    open: async () => slots,
    configure: (capacities) =>
      void (slots.limit = capacities && capacities.reduce((sum, capacity) => sum + capacity, 0)),
    stop: () => void (slots.isStopping = true),
    runSandbox: async () => void slots.held.add("s1"),
    stopSandbox: async () => void slots.held.delete("s1"),
  };
});

slotsContractTests("real", async (t) => {
  const { neighbors, open, clock, world, images, records } = resourcesFor(t);
  const owner = { type: "work", unit: "W1" } as const;
  let module: Awaited<ReturnType<typeof open>>;
  return {
    open: async () => (module = await open()).slots,
    configure: (capacities) =>
      void (neighbors.sandboxProviders.values = capacities && {
        providers: capacities.map((capacity, index) => lizard(`provider-${index}`, capacity)),
      }),
    stop: () => void (neighbors.operatingCondition.isStopping = true),
    async runSandbox(use) {
      const preparation = { number: 1, snapshot: "snap-1" };
      images.create("m1", {
        aggregate: { provider: "provider-0", preparation },
        answer: { kind: "ready" },
      });
      const image = { image: "m1", preparation: 1 };
      const r1 = { id: "r1", owner, slot: "s1", image };
      await module.sandboxes.request(r1);
      await clock.advance(0);
      const answer = await module.sandboxes.request(r1);
      if (answer.kind !== "ready") throw new Error(`the sandbox is not ready: ${answer.kind}`);
      world.end = "only stops";
      if (use === "used") {
        resourcesIn(records, clock).update(answer.resource, (current) => ({
          aggregate: { ...current, isUsed: true },
          answer: { kind: "used" },
        }));
      }
    },
    stopSandbox: async () => await clock.advance(10_000),
  };
});

test("an end whose hint fails has the same answer, and one line in the log", async (t) => {
  const { neighbors, logged, open } = resourcesFor(t);
  const { slots } = await open();
  const need = { id: "s1", owner: { type: "work", unit: "W1" } } as const;
  await slots.request(need);
  const error = new Error("Steering is not there");
  vi.spyOn(neighbors.slotChanges, "changed").mockRejectedValue(error);

  expect(await slots.end(need)).toEqual({ kind: "ended" });
  expect(await slots.read(need)).toEqual({ kind: "ended" });
  expect(logged).toEqual([{ code: "slot-changes-failed", error }]);
});
