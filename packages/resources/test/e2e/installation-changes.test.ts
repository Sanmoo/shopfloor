import { installationChangesContractTests } from "@factory/administration/api-test/installation-changes";
import { expect, test, vi } from "vitest";
import { lizard } from "../neighbors.ts";
import { r1, requested, resourcesFor, withSlot } from "./resources.ts";

installationChangesContractTests("real", async (t) => {
  const { open } = resourcesFor(t);
  return { open: async () => (await open()).installationChanges, owing: null };
});

test("only a Configuration that leaves a slot free tells who waits for one", async (t) => {
  const { module, neighbors } = await withSlot(t);
  const { sandboxProviders, slotChanges } = neighbors;
  const tellsWith = async (...capacities: number[]) => {
    sandboxProviders.values = {
      providers: capacities.map((capacity, i) => lizard(i === 0 ? "main" : `other-${i}`, capacity)),
    };
    const before = slotChanges.told;
    expect(await module.installationChanges.changed()).toEqual({ kind: "noted" });
    return slotChanges.told > before;
  };
  expect(await tellsWith(1)).toBe(false);
  expect(await tellsWith(0, 1)).toBe(false);
  expect(await tellsWith(2)).toBe(true);
  expect(await tellsWith(1, 1)).toBe(true);
  sandboxProviders.values = null;
  await module.installationChanges.changed();
  expect(slotChanges.told).toBe(2);
});

test("who waits for a slot may fail to hear it, and the change is noted all the same", async (t) => {
  const { open, neighbors, logged } = resourcesFor(t);
  const { installationChanges } = await open();
  const error = new Error("Steering is broken");
  vi.spyOn(neighbors.slotChanges, "changed").mockRejectedValueOnce(error);
  expect(await installationChanges.changed()).toEqual({ kind: "noted" });
  expect(logged).toEqual([{ code: "slot-changes-failed", error }]);
});

test("what waits for the Configuration goes on at once", async (t) => {
  const { module, clock, world, neighbors } = await requested(t);
  world.creation = "limit";
  await clock.advance(0);
  world.creation = "works";
  await clock.advance(1000);
  expect(world.instances.size).toBe(0);
  neighbors.sandboxProviders.values = { providers: [{ ...lizard("main", 1), size: "big" }] };
  await module.installationChanges.changed();
  await clock.advance(0);
  expect(world.received.map(({ size }) => size)).toEqual(["small", "big"]);
  expect(await module.sandboxes.request(r1)).toMatchObject({ kind: "ready" });
});
