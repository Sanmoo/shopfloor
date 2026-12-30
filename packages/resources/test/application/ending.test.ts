import { describe, expect, test, vi } from "vitest";
import type { Resource } from "../../src/domain/resource.ts";
import { markedKey } from "../doubles/provider-world.ts";
import { endless } from "../doubles/writes.ts";
import { lizard } from "../neighbors.ts";
import {
  during,
  installation,
  type Place,
  r1,
  requested,
  s1,
  stopInstallation,
} from "./installation.ts";

type Process = ReturnType<Place["create"]>;
const minute = 60_000;

const otherAccount = ({ world }: Pick<Place, "world">) =>
  void world.projects.set(markedKey, "prj_999");
const slotOf = ({ allocations }: Pick<Place, "allocations">) => allocations.get("s1")!.state;
const names = ({ due }: Pick<Process, "due">) => due().map(({ name }) => name);

/** `r1` was offered at 10:00:00, everybody knows it, and nobody used it. */
async function offered() {
  const place = await requested();
  await place.round();
  await place.round();
  await place.round();
  expect((await place.sandboxes.request(r1)).kind).toBe("ready");
  return place;
}

/** The slot of `r1` began to end, and the end of the sandbox is due now. */
async function ending() {
  const place = await offered();
  expect(await place.slots.end(s1)).toEqual({ kind: "ending" });
  expect(names(place)).toEqual(["end"]);
  return place;
}

/** The provider shows the machine of `r1`, stopped, and to erase it is due. */
async function stopped() {
  const place = await ending();
  place.world.end = "only stops";
  await place.round();
  await place.clock.advance(10_000);
  await place.round();
  expect(place.kept.get("S1")).toMatchObject({ cessation: "ended", outcome: "slot-unusable" });
  expect(names(place)).toEqual(["delete", "conclude"]);
  expect(place.world.ends).toHaveLength(1);
  return place;
}

describe("the end of a slot, in each point of the life of its sandbox", () => {
  test("before the request: the slot is free, and no sandbox comes", async () => {
    const { create, kept } = installation();
    const { slots, sandboxes } = create();
    expect(await slots.end(s1)).toEqual({ kind: "ended" });
    expect(await sandboxes.request(r1)).toEqual({ kind: "slot-unusable" });
    expect(kept.size).toBe(0);
  });

  test("with nothing sent: it is free at once, also without the key", async () => {
    const place = await requested();
    place.keys.clear();
    await place.round();
    expect(await place.slots.end(s1)).toEqual({ kind: "ended" });
    expect(place.neighbors.slotChanges.told).toBe(1);
    expect(place.due()).toEqual([]);
    expect(await place.sandboxes.request(r1)).toEqual({ kind: "slot-unusable" });
  });

  test("while the account answers, before the creation: nothing else is recorded in it", async () => {
    const place = await requested();
    during(place.world.provider, "account", async () => {
      expect(await place.slots.end(s1)).toEqual({ kind: "ended" });
      place.keys.clear();
    });
    await place.round();
    expect(place.kept.get("S1")).toMatchObject({ waiting: null, outcome: "slot-unusable" });
    expect(place.world.received).toEqual([]);
  });

  test("with the creation under way: it ends without opening, and only then the slot is free", async () => {
    const place = await requested();
    const { world, kept, slots, sandboxes, round, clock } = place;
    during(world.provider, "create", async () => {
      expect(await slots.end(s1)).toEqual({ kind: "ending" });
    });
    await round();
    expect(names(place)).toEqual(["dismiss"]);
    expect(await sandboxes.request(r1)).toEqual({ kind: "slot-unusable" });
    await round();
    await round();
    expect(world.instances.get("i-1")!.program.hellos).toEqual([]);
    expect(slotOf(place)).toBe("ending");
    await clock.advance(10_000);
    await round();
    expect(kept.get("S1")).toMatchObject({ isReady: false, outcome: "slot-unusable" });
    await round();
    expect(slotOf(place)).toBe("ended");
  });

  test("with the creation under way, that is refused by quota: it was never created", async () => {
    const place = await requested();
    place.world.creation = "limit";
    during(place.world.provider, "create", () => place.slots.end(s1));
    await place.round();
    expect(names(place)).toEqual(["dismiss"]);
    await place.round();
    expect(names(place)).toEqual(["conclude"]);
    await place.round();
    expect(slotOf(place)).toBe("ended");
    expect(place.world.received).toHaveLength(1);
  });

  test.each([
    { creation: "its answer is lost", until: 20_000, instance: "i-1", ends: 1 },
    { creation: "does not arrive", until: 5 * minute, instance: null, ends: 0 },
  ] as const)(
    "with a creation without an answer, that $creation: the slot is free only after that is known",
    async ({ creation, until, instance, ends }) => {
      const place = await requested();
      place.world.creation = creation;
      await place.round();
      expect(await place.slots.end(s1)).toEqual({ kind: "ending" });
      expect(await place.sandboxes.request(r1)).toEqual({ kind: "slot-unusable" });
      for (let passed = 0; passed < until; passed += 10_000) {
        expect(slotOf(place)).toBe("ending");
        await place.clock.advance(10_000);
        await place.round();
        await place.round();
      }
      expect(slotOf(place)).toBe("ended");
      expect(place.kept.get("S1")).toMatchObject({ instance, outcome: "slot-unusable" });
      expect(await place.sandboxes.request(r1)).toEqual({ kind: "slot-unusable" });
      expect(place.world.ends).toHaveLength(ends);
    },
  );

  test("just before it opens: the program inside is not even called", async () => {
    const place = await requested();
    await place.round();
    during(place.neighbors.sandboxProviders, "current", () => place.slots.end(s1));
    await place.round();
    expect(place.world.instances.get("i-1")!.program.hellos).toEqual([]);
    expect(names(place)).toEqual(["end"]);
  });

  test("while it opens: `ready` comes too late", async () => {
    const place = await requested();
    await place.round();
    const { link } = place.world.instances.get("i-1")!.program;
    during(link, "hello", () => place.slots.end(s1));
    await place.round();
    expect(place.kept.get("S1")).toMatchObject({ isReady: false, openProtections: [] });
    expect(names(place)).toEqual(["end"]);
  });

  test("in use: both protections stay, and nothing is sent", async () => {
    const place = await offered();
    place.kept.set("S1", { ...place.kept.get("S1")!, isUsed: true });
    expect(await place.slots.end(s1)).toEqual({ kind: "ending" });
    await place.clock.advance(24 * 60 * minute);
    expect(place.due()).toEqual([]);
    expect(place.kept.get("S1")).toMatchObject({ openProtections: ["use", "preservation"] });
    expect(slotOf(place)).toBe("ending");
  });
});

describe("while the account answers, before the end", () => {
  test("a stop does not hold it", async () => {
    const place = await ending();
    during(place.world.provider, "account", () => stopInstallation(place));
    await place.round();
    expect(place.world.ends).toHaveLength(1);
  });

  test.each<{ event: string; happens: (place: Place) => unknown; waiting: string | null }>([
    {
      event: "the key file goes away",
      happens: ({ keys }) => keys.clear(),
      waiting: "key-missing",
    },
    {
      event: "the key file gets the key of another account",
      happens: ({ keys, world }) => {
        keys.set("lizard-key", "another-key");
        world.projects.set("another-key", "prj_999");
      },
      waiting: "other-account",
    },
    {
      event: "the key is refused",
      happens: ({ world }) => world.projects.clear(),
      waiting: "key-refused",
    },
    {
      event: "the key becomes of another account",
      happens: otherAccount,
      waiting: "other-account",
    },
    {
      event: "the provider goes silent",
      happens: ({ world }) => void (world.isDown = true),
      waiting: null,
    },
  ])("$event: nothing is sent, nor counted", async ({ happens, waiting }) => {
    const place = await ending();
    during(place.world.provider, "account", () => happens(place));
    await place.round();
    expect(place.world.ends).toEqual([]);
    expect(place.kept.get("S1")).toMatchObject({ waiting, ending: { sendings: [] } });
  });

  test("the same, just after the record, does not take it back", async () => {
    const place = await ending();
    during(place.world.provider, "end", () => {
      expect(place.kept.get("S1")!.ending!.sendings).toHaveLength(1);
      place.keys.clear();
      stopInstallation(place);
    });
    await place.round();
    expect(place.kept.get("S1")!.ending!.sendings).toHaveLength(1);
    expect(place.world.ends).toHaveLength(1);
  });

  test("a condition that withholds it is asked again, and nothing is counted", async () => {
    const place = await ending();
    const { operatingCondition } = place.neighbors;
    vi.spyOn(operatingCondition, "check").mockResolvedValueOnce({ kind: "withheld" });
    expect(await place.round()).toEqual([{ waitSeconds: 60 }]);
    expect(place.world.ends).toEqual([]);
    await place.round();
    expect(place.world.ends).toHaveLength(1);
  });
});

test("the reason of the key stays while the provider is silent, and until the key works", async () => {
  const place = await ending();
  const { world, kept, clock, round } = place;
  world.projects.clear();
  await round();
  world.isDown = true;
  await round();
  expect(kept.get("S1")).toMatchObject({ waiting: "key-refused", ending: { looks: { done: 1 } } });
  world.projects.set(markedKey, "prj_123");
  world.isDown = false;
  await clock.advance(10_000);
  await round();
  expect(kept.get("S1")).toMatchObject({ waiting: null });
});

test("the same end twice at the same time sends one", async () => {
  const { world, due } = await ending();
  await Promise.all([...due(), ...due()].map((operation) => operation.run()));
  expect(world.ends).toHaveLength(1);
});

describe("what does not prove that it stopped", () => {
  test.each<{ what: string; happens: (place: Place) => unknown }>([
    { what: "the key sees another account", happens: otherAccount },
    { what: "the key is refused", happens: ({ world }) => world.projects.clear() },
    { what: "the provider is silent", happens: ({ world }) => void (world.isDown = true) },
    { what: "there is no key", happens: ({ keys }) => keys.clear() },
    {
      what: "the key becomes of another account just before the reading",
      happens: (place) => during(place.world.provider, "read", () => otherAccount(place)),
    },
    {
      what: "the provider goes silent just before the reading",
      happens: ({ world }) => during(world.provider, "read", () => void (world.isDown = true)),
    },
  ])("$what, and the machine runs", async ({ happens }) => {
    const place = await ending();
    place.world.end = "does not arrive";
    await place.round();
    happens(place);
    for (let hours = 0; hours < 24; hours += 1) {
      await place.clock.advance(60 * minute);
      await place.round();
    }
    expect(place.kept.get("S1")).toMatchObject({ cessation: null, outcome: null });
    expect(slotOf(place)).toBe("ending");
    // No reading shows it alive, and so it is not sent again.
    expect(place.world.ends).toHaveLength(1);
    expect(await place.slots.end(s1)).toEqual({ kind: "ending" });
  });

  test("the Configuration points to another project, and the account of origin is the one that counts", async () => {
    const place = await ending();
    place.world.end = "refused";
    await place.round();
    place.neighbors.sandboxProviders.values = {
      providers: [{ ...lizard("main", 1), project: "prj_999" }],
    };
    place.world.projects.set("another-key", "prj_999");
    place.keys.set("lizard-key", "another-key");
    await place.clock.advance(10_000);
    await place.round();
    expect(place.world.readings).toEqual([]);
    expect(place.kept.get("S1")).toMatchObject({ waiting: "other-account", outcome: null });
  });
});

test("a reading that fails only waits for the next look, also with a sending left", async () => {
  const place = await ending();
  const { world, clock, round } = place;
  world.end = "refused";
  await round();
  await clock.advance(5 * minute);
  // Only the reading fails: the account answers before it, and after.
  during(world.provider, "read", () => {
    world.isDown = true;
    during(world.provider, "account", () => void (world.isDown = false));
  });
  await round();
  world.isDown = false;
  expect(world.ends).toHaveLength(1);
  await clock.advance(5 * minute);
  await round();
  expect(world.ends).toHaveLength(2);
});

test.each(["does not arrive", "has no effect"] as const)(
  "an end that %s is sent again after 5 minutes, because the machine still runs",
  async (first) => {
    const place = await ending();
    const { world, clock, round } = place;
    world.end = first;
    await round();
    world.end = "works";
    await clock.advance(minute);
    await round();
    expect(world.ends).toHaveLength(1);
    await clock.advance(4 * minute);
    await round();
    expect(world.ends).toHaveLength(2);
    await clock.advance(5 * minute);
    await round();
    await round();
    expect(slotOf(place)).toBe("ended");
  },
);

test("an end whose answer was lost is proved by the reading", async () => {
  const place = await ending();
  place.world.end = "its answer is lost";
  await place.round();
  await place.clock.advance(10_000);
  await place.round();
  expect(place.kept.get("S1")).toMatchObject({ cessation: "absent" });
  expect(names(place)).toEqual(["conclude"]);
  await place.round();
  expect(slotOf(place)).toBe("ended");
  expect(place.neighbors.slotChanges.told).toBe(1);
  expect(place.world.ends).toHaveLength(1);
});

describe("to erase what stopped", () => {
  test("is asked for once, also when its answer is lost, and does not hold the slot", async () => {
    const place = await stopped();
    place.world.end = "does not arrive";
    await place.round();
    expect(slotOf(place)).toBe("ended");
    expect(place.world.ends).toHaveLength(2);
    expect(place.due()).toEqual([]);
    expect(place.create().due()).toEqual([]);
    expect(place.kept.get("S1")).toMatchObject({ cessation: "ended", isCleaned: true });
  });

  test("twice at the same time sends one, and the slot gives one hint", async () => {
    const { world, due, neighbors } = await stopped();
    await Promise.all([...due(), ...due()].map((operation) => operation.run()));
    expect(world.ends).toHaveLength(2);
    expect(neighbors.slotChanges.told).toBe(1);
  });

  test.each<{ event: string; happens: (place: Place) => unknown }>([
    { event: "the team stops the Installation", happens: stopInstallation },
    { event: "the key file goes away", happens: ({ keys }) => keys.clear() },
    { event: "the key is refused", happens: ({ world }) => world.projects.clear() },
    { event: "the key becomes of another account", happens: otherAccount },
  ])("$event while the account answers: it is not sent, now or later", async ({ happens }) => {
    const place = await stopped();
    during(place.world.provider, "account", () => happens(place));
    await place.round();
    expect(place.world.ends).toHaveLength(1);
    expect(slotOf(place)).toBe("ended");
    expect(place.due()).toEqual([]);
  });

  test("its provider may already have left the Configuration", async () => {
    const place = await stopped();
    place.neighbors.sandboxProviders.values = { providers: [lizard("other", 1)] };
    await place.round();
    expect(place.world.ends).toHaveLength(1);
    expect(place.due()).toEqual([]);
  });

  test.each(["use", "preservation"] as const)("waits while the %s is open", async (protection) => {
    const place = await stopped();
    place.kept.set("S1", {
      ...place.kept.get("S1")!,
      isUsed: true,
      openProtections: [protection],
    });
    expect(place.due()).toEqual([]);
    expect(slotOf(place)).toBe("ending");
  });
});

test("one that does not open in 3 minutes ends, and its slot goes on for another", async () => {
  const place = await requested();
  const { world, kept, clock, round, sandboxes } = place;
  world.bootSeconds = 3600;
  await round();
  await round();
  await clock.advance(3 * minute - 1);
  await round();
  expect(kept.get("S1")).toMatchObject({ ending: null });
  await clock.advance(1);
  await round();
  expect(kept.get("S1")).toMatchObject({ openProtections: [], outcome: null });
  expect(await sandboxes.request(r1)).toMatchObject({ kind: "wait", reason: { code: "creating" } });
  await round();
  await clock.advance(10_000);
  expect((await sandboxes.request(r1)).kind).toBe("wait");
  await round();

  const failed = { kind: "failed", reason: { code: "not-operable" } };
  expect(await sandboxes.request(r1)).toMatchObject(failed);
  expect(slotOf(place)).toBe("granted");
  world.bootSeconds = 0;
  const r2 = { ...r1, id: "r2" };
  expect((await sandboxes.request(r2)).kind).toBe("wait");
  await round();
  await round();
  expect(await sandboxes.request(r2)).toMatchObject({ kind: "ready" });

  // The end of the slot reaches only the one that still runs.
  await place.slots.end(s1);
  expect(kept.get("S1")!.ending!.reason).toBe("not-operable");
  expect(names(place)).toEqual(["end"]);
});

test("a try to open that nobody answers does not pass the 3 minutes of the first one", async () => {
  const place = await requested();
  const { world, kept, clock, round } = place;
  world.bootSeconds = 3600;
  await round();
  await round();
  await clock.advance(minute);
  const never = new Promise<never>(() => {});
  const { link } = world.instances.get("i-1")!.program;
  vi.spyOn(link, "start").mockReturnValue(never);
  const opening = round();
  await clock.advance(2 * minute - 1);
  expect(kept.get("S1")).toMatchObject({ ending: null });
  await clock.advance(1);
  await opening;
  expect(place.silences).toEqual(["the time to open ended"]);
  expect(kept.get("S1")).toMatchObject({ ending: { reason: "not-operable" } });
});

describe("between the last question and the request nothing else is asked, and nothing waits", () => {
  test.each([
    { request: "the end", arrive: ending },
    { request: "to erase", arrive: stopped },
  ])("$request", async ({ arrive }) => {
    const { neighbors, world, round } = await arrive();
    const others = [
      vi.spyOn(neighbors.sandboxProviders, "current"),
      vi.spyOn(world.provider, "account"),
    ];
    const before = world.ends.length;
    let sent: Promise<number> | undefined;
    const check = vi.spyOn(neighbors.operatingCondition, "check").mockImplementationOnce(() => {
      const answer = Promise.resolve({ kind: "allowed" } as const);
      // The second turn after the answer: one `await` before the request would let a stop in.
      sent = answer.then(() => {}).then(() => world.ends.length);
      return answer;
    });
    const end = vi.spyOn(world.provider, "end");
    await round();
    expect(await sent).toBe(before + 1);
    const [asked] = check.mock.invocationCallOrder;
    expect(end.mock.invocationCallOrder).toEqual([asked! + 1]);
    for (const { mock } of others) {
      expect(Math.max(...mock.invocationCallOrder)).toBeLessThan(asked!);
    }
  });
});

describe("a fall, from the end of the slot until nothing is left", () => {
  /** What a caller and the loop do in 20 minutes, unless the process falls. */
  async function whole({ slots, round }: Process, { clock }: Pick<Place, "clock">) {
    await slots.end(s1);
    for (let looks = 0; looks < 120; looks += 1) {
      await round();
      await clock.advance(10_000);
    }
  }
  const sendingsOf = ({ ending: end }: Resource) => end?.sendings ?? [];

  // The slot ends, the sandbox is dismissed, the end is sent, it is proved, each of the two modules knows it, to erase it, and the slot is free.
  test.each([0, 1, 2, 3, 4, 5, 6, 7, 8])("after %i of the 8 writes", async (last) => {
    const place = await offered();
    const { world, writes, kept, create } = place;
    world.end = "only stops";
    Object.assign(writes, { done: 0, last });
    await whole(create(), place).catch(() => {});
    expect(writes.done).toBe(last);
    const before = sendingsOf(kept.get("S1")!);

    Object.assign(writes, endless());
    await whole(create(), place);
    expect(writes.done).toBe(8 - last);
    expect(slotOf(place)).toBe("ended");
    const after = kept.get("S1")!;
    expect(after).toMatchObject({ cessation: "ended", isCleaned: true, outcome: "slot-unusable" });
    expect(after.told).toEqual({ execution: "over", engineering: "over" });
    // What was sent goes on counted.
    expect(sendingsOf(after).slice(0, before.length)).toEqual(before);
    expect(world.ends.length).toBeLessThanOrEqual(2);
  });

  test.each([
    { request: "the end", arrive: ending, sendings: 2 },
    { request: "to erase", arrive: stopped, sendings: 1 },
  ])("between the record of $request and the request", async ({ arrive, sendings }) => {
    const place = await arrive();
    const { world, writes, kept, create, round } = place;
    world.end = "only stops";
    vi.spyOn(world.provider, "end").mockImplementationOnce(async () => {
      writes.last = writes.done;
      throw new Error("the process fell");
    });
    await expect(round()).rejects.toThrow("the process fell");

    Object.assign(writes, endless());
    await whole(create(), place);
    expect(sendingsOf(kept.get("S1")!)).toHaveLength(sendings);
    expect(world.instances.get("i-1")!.state).toBe("stopped");
    expect(slotOf(place)).toBe("ended");
  });
});
