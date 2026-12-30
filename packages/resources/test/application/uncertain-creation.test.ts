import { describe, expect, test } from "vitest";
import { markedKey } from "../doubles/provider-world.ts";
import { during, type Place, r1, requested, s1, waits } from "./installation.ts";

const second = 1000;
const minute = 60 * second;
const hour = 60 * minute;
const r2 = { ...r1, id: "r2" };

type Sent = Awaited<ReturnType<typeof requested>>;

/** The creation of `r1` left at 10:00:00, and nobody knows what became of it. */
async function uncertain(creation: "does not arrive" | "its answer is lost"): Promise<Sent> {
  const place = await requested();
  place.world.creation = creation;
  await place.round();
  place.world.creation = "works";
  return place;
}

/** The loop, during this time. */
async function pass({ clock, round }: Sent, ms: number) {
  for (let left = ms; left > 0; left -= 10 * second) {
    await clock.advance(Math.min(left, 10 * second));
    await round();
    await round();
  }
}

test.each([
  { listedAfterSeconds: 0, foundAt: 10 },
  { listedAfterSeconds: 45, foundAt: 60 },
  { listedAfterSeconds: 299, foundAt: 300 },
])(
  "an instance that appears after $listedAfterSeconds s is ended, and only then the request fails",
  async ({ listedAfterSeconds, foundAt }) => {
    const place = await uncertain("its answer is lost");
    const { world, kept, sandboxes } = place;
    world.listedAfterSeconds = listedAfterSeconds;
    await pass(place, (foundAt - 1) * second);
    expect(world.ends).toEqual([]);
    expect(await sandboxes.request(r1)).toMatchObject(waits("creating"));
    expect(await sandboxes.request(r2)).toMatchObject(waits("previous-not-ceased"));

    await pass(place, second);
    expect(world.ends).toHaveLength(1);
    expect(kept.get("S1")).toMatchObject({ instance: "i-1", openProtections: [], outcome: null });
    expect(await sandboxes.request(r1)).toMatchObject(waits("creating"));

    await pass(place, 10 * second);
    const recovered = { kind: "failed", reason: { code: "recovered" } };
    expect(await sandboxes.request(r1)).toMatchObject(recovered);
    expect(kept.get("S1")).toMatchObject({ cessation: "absent" });
    expect(world.instances.get("i-1")!.program.hellos).toEqual([]);
    expect(world.received).toHaveLength(1);
    expect(await sandboxes.request(r2)).toMatchObject(waits("creating"));
  },
);

test("nothing appears: it was not created only after 5 minutes, also with a restart", async () => {
  const place = await uncertain("does not arrive");
  const { world, kept, clock, sandboxes } = place;
  await pass(place, 2 * minute);
  const restarted = { ...place, ...place.create() };
  restarted.recover();
  await pass(restarted, 3 * minute - 1);
  expect(kept.get("S1")!.outcome).toBeNull();
  expect(await sandboxes.request(r1)).toMatchObject(waits("creating"));

  await clock.advance(1);
  await restarted.round();
  const failed = { kind: "failed", reason: { code: "provider-failure" } };
  expect(await sandboxes.request(r1)).toMatchObject(failed);
  expect(world.searches.map((instant) => instant.slice(11, 19))).toEqual([
    "10:00:10",
    "10:00:30",
    "10:01:00",
    "10:05:00",
  ]);
  expect(world.received).toHaveLength(1);
  expect(await sandboxes.request(r2)).toMatchObject(waits("creating"));
});

describe("what does not prove that it was not created", () => {
  const otherAccount = ({ world }: Place) => void world.projects.set(markedKey, "prj_999");
  const fail = ({ world }: Place) => void (world.isDown = true);
  test.each<{ what: string; happens: (place: Place) => unknown }>([
    { what: "the key sees another account", happens: otherAccount },
    { what: "the key is refused", happens: ({ world }) => world.projects.clear() },
    { what: "the provider is silent", happens: fail },
    { what: "there is no key", happens: ({ keys }) => keys.clear() },
    {
      what: "the key becomes of another account just before the search",
      happens: (place) => during(place.world.provider, "find", () => otherAccount(place)),
    },
    {
      what: "the provider goes silent just before the search",
      happens: (place) => during(place.world.provider, "find", () => fail(place)),
    },
    {
      what: "the provider goes silent just after the search",
      happens: ({ world }) => {
        // To another account nothing is there, and then nobody says that it is another one.
        during(world.provider, "find", () => {
          world.projects.set(markedKey, "prj_999");
          during(world.provider, "account", () => void (world.isDown = true));
        });
      },
    },
  ])("$what, for a day: it goes on being looked for, and is ended", async ({ happens }) => {
    const place = await uncertain("its answer is lost");
    const { world, keys, kept, clock, round } = place;
    happens(place);
    for (let hours = 0; hours < 24; hours += 1) {
      await clock.advance(hour);
      await round();
    }
    expect(kept.get("S1")).toMatchObject({ instance: null, outcome: null });
    expect(world.ends).toEqual([]);

    world.isDown = false;
    world.projects.set(markedKey, "prj_123");
    keys.set("lizard-key", markedKey);
    await pass(place, 31 * minute);
    expect(world.instances.get("i-1")!.state).toBe("deleted");
    expect(kept.get("S1")).toMatchObject({ cessation: "absent", outcome: "recovered" });
    expect(world.received).toHaveLength(1);
  });
});

test("a search that fails waits for the next look", async () => {
  const place = await uncertain("its answer is lost");
  const { world, clock, round, due } = place;
  await clock.advance(10 * second);
  during(world.provider, "find", () => void (world.isDown = true));
  await round();
  world.isDown = false;
  expect(due()).toEqual([]);
  await clock.advance(20 * second);
  await round();
  expect(world.searches).toHaveLength(2);
  expect(world.ends).toEqual([]);
  await round();
  expect(world.ends).toHaveLength(1);
});

test("a search that began before the end of the window, and ended after it, proves nothing", async () => {
  const place = await uncertain("does not arrive");
  const { world, kept, clock, round } = place;
  await clock.advance(5 * minute - 1);
  during(world.provider, "find", () => clock.advance(20 * second));
  await round();
  expect(kept.get("S1")!.outcome).toBeNull();
  await round();
  expect(kept.get("S1")!.outcome).toBe("provider-failure");
});

test("while the key does not work nothing is asked, and the reason is told", async () => {
  const place = await uncertain("its answer is lost");
  const { world, keys, clock, round, sandboxes } = place;
  keys.clear();
  await clock.advance(10 * second);
  expect(await round()).toEqual([{ waitSeconds: 60 }]);
  expect(world.searches).toEqual([]);
  expect(await sandboxes.request(r1)).toMatchObject(waits("key-missing"));

  // The key works, also if the search then fails.
  keys.set("lizard-key", markedKey);
  during(world.provider, "find", () => void (world.isDown = true));
  await round();
  expect(world.searches).toHaveLength(1);
  expect(await sandboxes.request(r1)).toMatchObject(waits("creating"));
});

test("it is found, and the provider goes silent: it is known, and its end is due", async () => {
  const place = await uncertain("its answer is lost");
  const { world, kept, clock, round } = place;
  await clock.advance(10 * second);
  during(world.provider, "find", () =>
    during(world.provider, "account", () => void (world.isDown = true)),
  );
  await round();
  expect(kept.get("S1")).toMatchObject({ instance: "i-1", ending: { reason: "recovered" } });
});

test("the slot ends while the search is answered: it ends because of the slot", async () => {
  const place = await uncertain("its answer is lost");
  const { world, kept, clock, round, slots } = place;
  await clock.advance(10 * second);
  during(world.provider, "find", () => slots.end(s1));
  await round();
  expect(kept.get("S1")!.ending!.reason).toBe("slot-unusable");
});

test("the same search twice at the same time gives one end", async () => {
  const { world, clock, due, round } = await uncertain("its answer is lost");
  await clock.advance(10 * second);
  await Promise.all([...due(), ...due()].map((operation) => operation.run()));
  await round();
  expect(world.searches).toHaveLength(2);
  expect(world.ends).toHaveLength(1);
});
