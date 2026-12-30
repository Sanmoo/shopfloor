import { expect, test } from "vitest";
import {
  slotOccupationContractTests,
  slotOccupationStandIn,
  slotOfW1,
} from "../../api-test/slot-occupation.ts";
import { lizard } from "../neighbors.ts";
import { damage, offered, r1, resourcesFor, s1 } from "./resources.ts";
import { readyImage } from "../image.ts";

slotOccupationContractTests("stand-in", async () => {
  const occupation = slotOccupationStandIn();
  const take = (slots: (typeof occupation)["kept"]["slots"]) => {
    const { limit } = occupation.kept.total;
    occupation.kept = { total: { limit, taken: slots.length }, slots };
  };
  return {
    open: async () => occupation,
    take: async () => take([slotOfW1.inUse]),
    end: async () => take([slotOfW1.ending]),
    configure(capacity) {
      const { total } = occupation.kept;
      occupation.kept = { ...occupation.kept, total: { ...total, limit: capacity ?? 0 } };
    },
  };
});

slotOccupationContractTests("real", async (t) => {
  const { images, clock, world, neighbors, open } = resourcesFor(t);
  images.create("m1", { aggregate: readyImage(), answer: { kind: "ready" } });
  let module = await open();
  return {
    async open() {
      module = await open();
      return module.slotOccupation;
    },
    async take() {
      await module.slots.request(s1);
      await module.sandboxes.request(r1);
      await clock.advance(0);
      await module.sandboxes.request(r1);
    },
    async end() {
      await clock.advance(3600_000);
      world.end = "has no effect";
      await module.slots.end(s1);
    },
    configure(capacity) {
      const { sandboxProviders } = neighbors;
      sandboxProviders.values =
        capacity === null ? null : { providers: [lizard("main", capacity)] };
    },
  };
});

test("a damaged sandbox still holds its slot, and says that nothing proves its end", async (t) => {
  const place = await offered(t);
  const { module, clock, world } = place;
  damage(t, place, "resources");
  await expect(module.slots.end(s1)).rejects.toThrow("cannot be read");
  await clock.advance(3600_000);
  const slot = {
    owner: s1.owner,
    state: "ending",
    waiting: [{ code: "cessation-unconfirmed" }],
  };
  expect(await module.slotOccupation.read()).toMatchObject({ total: { taken: 1 }, slots: [slot] });
  expect(world.ends).toEqual([]);
  const { failures, unreadable } = await module.resourceFailures.list();
  expect(unreadable).toMatchObject([{ what: "a Sandbox" }]);
  // The loop says it of the slot too, which cannot be concluded.
  expect(failures).toMatchObject([
    { object: expect.stringMatching("^resource/"), operation: "plan" },
    { object: "slot/s1", operation: "plan" },
  ]);
  expect(await module.resourceAttention.list()).toEqual({ kind: "read", issues: [] });
});
