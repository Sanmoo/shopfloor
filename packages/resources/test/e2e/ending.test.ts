import { expect, test, type TestContext } from "vitest";
import type { Resource } from "../../src/domain/resource.ts";
import { markedKey } from "../doubles/provider-world.ts";
import { resourcesFor } from "./resources.ts";

const owner = { type: "work", unit: "W1" } as const;
const s1 = { id: "s1", owner };
const r1 = { id: "r1", owner, slot: "s1", image: { image: "m1", preparation: 1 } };
const second = 1000;
const minute = 60 * second;
const hour = 60 * minute;

/** `r1` is ready, and nobody used it. It is 22:00:00. */
async function offered(t: TestContext) {
  const place = resourcesFor(t);
  place.images.create("m1", {
    aggregate: { provider: "main", preparation: { number: 1, snapshot: "snap-1" } },
    answer: { kind: "ready" },
  });
  const module = await place.open();
  await place.clock.advance(12 * hour - minute);
  await module.slots.request(s1);
  await module.sandboxes.request(r1);
  await place.clock.advance(minute);
  expect(await module.sandboxes.request(r1)).toMatchObject({ kind: "ready" });
  return {
    ...place,
    module,
    resource: () =>
      JSON.parse(
        String(place.records.read.one("SELECT document FROM resources")!["document"]),
      ) as Resource,
  };
}

const timesOf = (instants: readonly string[]) => instants.map((instant) => instant.slice(11, 19));

test("a sandbox that nobody used ends with its slot, in 10 seconds", async (t) => {
  const { module, clock, world, neighbors, logged } = await offered(t);
  expect(await module.slots.end(s1)).toEqual({ kind: "ending" });
  await clock.advance(9 * second);
  expect(await module.slots.read(s1)).toEqual({ kind: "ending" });
  await clock.advance(second);
  expect(await module.slots.read(s1)).toEqual({ kind: "ended" });
  expect(await module.sandboxes.request(r1)).toEqual({ kind: "slot-unusable" });
  expect(neighbors.slotChanges.told).toBe(1);
  await clock.advance(24 * hour);
  expect(timesOf(world.ends)).toEqual(["22:00:00"]);
  expect(timesOf(world.readings)).toEqual(["22:00:10"]);
  expect(logged).toEqual([]);
});

test("a machine that stopped, and that the provider still shows, is erased with one request", async (t) => {
  const { module, clock, world, resource } = await offered(t);
  world.end = "only stops";
  await module.slots.end(s1);
  await clock.advance(10 * second);
  expect(await module.slots.read(s1)).toEqual({ kind: "ended" });
  await clock.advance(24 * hour);
  expect(timesOf(world.ends)).toEqual(["22:00:00", "22:00:10"]);
  expect(resource()).toMatchObject({ cessation: "ended", isCleaned: true });
});

test("the provider accepts the end, and is silent the whole night: 30 looks until 10:40, and they go on", async (t) => {
  const { module, clock, world, open } = await offered(t);
  await module.slots.end(s1);
  await clock.advance(0);
  world.isDown = true;
  world.accounts.length = 0;
  await clock.advance(5 * hour);
  const { slots } = await open();
  await clock.advance(7 * hour + 40 * minute);
  expect(world.accounts).toHaveLength(30);
  const looks = timesOf(world.accounts);
  expect(looks.slice(0, 5)).toEqual(["22:00:10", "22:00:30", "22:01:00", "22:05:00", "22:10:00"]);
  expect(looks.at(-1)).toBe("10:40:00");

  await clock.advance(40 * minute);
  world.isDown = false;
  await clock.advance(20 * minute - 1);
  expect(timesOf(world.accounts).slice(30)).toEqual(["11:10:00"]);
  expect(await slots.read(s1)).toEqual({ kind: "ending" });
  await clock.advance(1);
  expect(timesOf(world.readings)).toEqual(["11:40:00"]);
  expect(await slots.read(s1)).toEqual({ kind: "ended" });
  expect(timesOf(world.ends)).toEqual(["22:00:00"]);
});

test("three refusals, with a restart after each one, and no fourth sending", async (t) => {
  const { module, clock, world, open } = await offered(t);
  world.end = "refused";
  await module.slots.end(s1);
  await clock.advance(2 * minute);
  await open();
  await clock.advance(18 * minute);
  expect(timesOf(world.ends)).toEqual(["22:00:00", "22:05:00"]);
  await open();
  await clock.advance(30 * minute);
  const { slots } = await open();
  world.end = "works";
  await clock.advance(12 * hour + 10 * minute);
  expect(timesOf(world.ends)).toEqual(["22:00:00", "22:05:00", "22:40:00"]);

  // The team ends it in the panel of the provider, at 11:00.
  world.instances.get("i-1")!.state = "deleted";
  await clock.advance(10 * minute);
  expect(timesOf(world.readings).at(-1)).toBe("11:10:00");
  expect(await slots.read(s1)).toEqual({ kind: "ended" });
});

test("with the key of another account nothing is sent, and the end goes on in the next look", async (t) => {
  const { module, clock, world, keys, resource } = await offered(t);
  // It sees another project: to it, the machine does not exist.
  keys.set("lizard-key", "another-key");
  world.projects.set("another-key", "prj_999");
  await module.slots.end(s1);
  await clock.advance(7 * minute);
  expect(world.ends).toEqual([]);
  expect(await module.slots.read(s1)).toEqual({ kind: "ending" });
  expect(resource()).toMatchObject({
    waiting: "other-account",
    ending: { looks: { since: "2026-12-28T22:00:00.000Z" } },
  });

  keys.set("lizard-key", markedKey);
  await clock.advance(3 * minute);
  expect(timesOf(world.ends)).toEqual(["22:10:00"]);
  expect(resource().waiting).toBeNull();
  await clock.advance(30 * minute);
  expect(await module.slots.read(s1)).toEqual({ kind: "ended" });
});

type Offered = Awaited<ReturnType<typeof offered>>;

test.for<{ reason: string; spoil: (place: Offered) => void }>([
  { reason: "key-missing", spoil: ({ keys }) => keys.clear() },
  { reason: "key-refused", spoil: ({ world }) => world.projects.clear() },
])(
  "$reason: nothing is read or sent, and it goes on in 60 seconds after it is back",
  async ({ reason, spoil }, t) => {
    const place = await offered(t);
    const { module, clock, world, keys, resource } = place;
    spoil(place);
    await module.slots.end(s1);
    await clock.advance(20 * minute - 1);
    expect(resource()).toMatchObject({ waiting: reason, ending: { looks: { done: 0 } } });
    expect([...world.readings, ...world.ends]).toEqual([]);

    keys.set("lizard-key", markedKey);
    world.projects.set(markedKey, "prj_123");
    await clock.advance(minute);
    expect(timesOf(world.readings)).toEqual(["22:20:00"]);
    expect(timesOf(world.ends)).toEqual(["22:20:00"]);
    await clock.advance(20 * minute);
    expect(await module.slots.read(s1)).toEqual({ kind: "ended" });
  },
);
