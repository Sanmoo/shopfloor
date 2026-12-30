import { expect, test } from "vitest";
import {
  ownerResourcesContractTests,
  ownerResourcesStandIn,
  situations,
  type SituationOfResource,
} from "../../api-test/owner-resources.ts";
import { begun, damage, owner, r1, requested, s1, withSlot } from "./resources.ts";

ownerResourcesContractTests("stand-in", async () => {
  const ownerResources = ownerResourcesStandIn();
  return {
    open: async () => ownerResources,
    async reach(situation) {
      const view = { resource: "S1", provider: "main", ...situations[situation] };
      ownerResources.kept.set("W1", [view]);
      return "S1";
    },
  };
});

const files = [{ path: "Dockerfile", content: Buffer.from("FROM ubuntu"), executable: false }];

ownerResourcesContractTests("real", async (t) => {
  let place: Awaited<ReturnType<typeof withSlot>> | undefined;
  async function ends(effect: "only stops" | "has no effect" | "works") {
    place = await requested(t);
    const { clock, module, world } = place;
    await clock.advance(0);
    world.end = effect;
    await module.slots.end(s1);
    await clock.advance(10_000);
  }
  const reaches: Record<SituationOfResource, () => Promise<unknown>> = {
    async requested() {
      place = await requested(t);
      place.world.creation = "limit";
      await place.clock.advance(0);
    },
    async active() {
      place = await requested(t);
      await place.clock.advance(0);
      await place.module.sandboxes.request(r1);
    },
    ending: () => ends("has no effect"),
    ended: () => ends("only stops"),
    absent: () => ends("works"),
    async "not-created"() {
      place = await requested(t);
      place.world.creation = "invalid";
      await place.clock.advance(0);
    },
    async constructing() {
      place = await withSlot(t);
      place.world.work.scriptSeconds = 600;
      await place.module.images.obtain({ owner, slot: "s1", files, supersedes: null });
      await begun(place);
    },
  };
  return {
    // A command of the team reads the records with no Controller, and nothing goes on meanwhile.
    open: async () => (await place!.open("cli")).ownerResources,
    async reach(situation) {
      await reaches[situation]();
      return String(place!.records.read.one("SELECT id FROM resources")!["id"]);
    },
  };
});

test("with a damaged record nothing is said of its owner, and of the others it is", async (t) => {
  const place = await requested(t);
  const { module } = place;
  damage(t, place, "resources");
  await expect(module.ownerResources.read({ owner })).rejects.toThrow("cannot be read");
  const other = { type: "work", unit: "W2" } as const;
  expect(await module.ownerResources.read({ owner: other })).toMatchObject({ resources: [] });
});
