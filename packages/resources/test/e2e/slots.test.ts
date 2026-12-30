import { expect, test, vi } from "vitest";
import { slotsContractTests, slotsStandIn } from "../../api-test/slots.ts";
import { lizard } from "../neighbors.ts";
import { resourcesFor } from "./resources.ts";

slotsContractTests("stand-in", async () => {
  const slots = slotsStandIn(1);
  return {
    open: async () => slots,
    configure: (capacities) =>
      void (slots.limit = capacities && capacities.reduce((sum, capacity) => sum + capacity, 0)),
    stop: () => void (slots.isStopping = true),
  };
});

slotsContractTests("real", async (t) => {
  const { neighbors, open } = resourcesFor(t);
  return {
    open: async () => (await open()).slots,
    configure: (capacities) =>
      void (neighbors.sandboxProviders.values = capacities && {
        providers: capacities.map((capacity, index) => lizard(`provider-${index}`, capacity)),
      }),
    stop: () => void (neighbors.operatingCondition.isStopping = true),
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
