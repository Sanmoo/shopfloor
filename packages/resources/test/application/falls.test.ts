import { describe, expect, test } from "vitest";
import type { Resource } from "../../src/domain/resource.ts";
import { endless } from "../doubles/writes.ts";
import { c1, installation, owner, type Place, r1, s1 } from "./installation.ts";

const S1 = { resource: "S1" };
type Process = ReturnType<Place["create"]>;
type Meanwhile = (place: Place, process: Process) => unknown;
const lookSeconds = 10;

/**
 * What Execution, Steering and the loop do with one request, from any point where it may be: until it has an answer,
 * the life of a sandbox that is ready is read, the slot ends, and nothing is left to do.
 */
async function live(place: Place, meanwhile: Meanwhile) {
  const process = place.create();
  process.recover();
  async function until(isDone: () => Promise<boolean>) {
    for (let looks = 0; !(await isDone()); looks += 1) {
      if (looks > 400) throw new Error("it never ends");
      await process.round();
      await place.clock.advance(lookSeconds * 1000);
    }
  }
  await until(async () => (await process.sandboxes.request(r1)).kind !== "wait");
  await meanwhile(place, process);
  if (place.kept.get("S1")?.isOffered) {
    await process.situation.verify(S1);
    await until(async () => (await process.situation.read(S1)).kind !== "verifying");
    // Who used it repeats this until there is an answer.
    if (place.kept.get("S1")!.isUsed) {
      await process.sandboxes.releaseUse(S1);
      await process.preservation.release(S1);
    }
  }
  await process.slots.end(s1);
  await until(
    async () =>
      process.due().length === 0 &&
      process.notices().length === 0 &&
      place.allocations.get("s1")!.state === "ended",
  );
}

const creationsOf = ({ world }: Place) => world.received.map(({ resource }) => resource);

/** What no fall may take back. */
function isKept(before: Resource, after: Resource) {
  expect(before.openProtections).toEqual(expect.arrayContaining([...after.openProtections]));
  const { creation, instance, outcome } = before;
  const known = Object.entries({ creation, instance, outcome }).filter(([, fact]) => fact !== null);
  expect(after).toMatchObject(Object.fromEntries(known));
  const sentOf = ({ ending }: Resource) => ending?.sendings ?? [];
  expect(sentOf(after).slice(0, sentOf(before).length)).toEqual(sentOf(before));
}

/** Nobody pays for a machine that was forgotten, the owner may have another one, and who used this one knows its end. */
function isEmpty(place: Place) {
  const { world, allocations, kept } = place;
  expect([...world.instances.values()].filter(({ state }) => state === "running")).toEqual([]);
  expect([...allocations.values()].map(({ state }) => state)).toEqual(["ended"]);
  for (const { outcome } of kept.values()) expect(outcome).not.toBeNull();
  for (const facts of Object.values(place.heard)) expect(facts.at(-1)).toBe("over");
  expect(new Set(creationsOf(place)).size).toBe(creationsOf(place).length);
}

const stop = ({ world }: Place) => {
  for (const instance of world.instances.values()) instance.state = "stopped";
};
const nothing = () => {};
/** A command runs there: there is progress inside. */
const use: Meanwhile = (_place, { operation }) => operation.run(c1);
/** Engineering cannot keep the progress, and the team gives it up. What was already confirmed is not asked again. */
const giveUp: Meanwhile = async (place, process) => {
  await use(place, process);
  const { isOffered, episodes } = place.kept.get("S1")!;
  if (!isOffered || episodes.closed.length > 0) return;
  const e1 = { ...S1, episode: "e1" };
  await process.preservation.openEpisode(e1);
  const answer = await process.discards.discard({ owner, episode: "e1", act: "a1" });
  expect(answer).toEqual({ kind: "released" });
  const { openProtections, discards } = place.kept.get("S1")!;
  expect(openProtections).not.toContain("preservation");
  expect(discards).toEqual([{ episode: "e1", act: "a1" }]);
  await process.preservation.closeEpisode(e1);
};

// After the record of what is sent, the request leaves, and a fall there loses its answer.
describe.each<{
  history: string;
  begins: (place: Place) => void;
  meanwhile: Meanwhile;
  outcome: string;
}>([
  {
    history: "asked for, created, opened, read, ended and erased",
    begins: ({ world }) => void (world.end = "only stops"),
    meanwhile: nothing,
    outcome: "slot-unusable",
  },
  {
    history: "created without an answer, found and ended",
    begins: ({ world }) => {
      world.creation = "its answer is lost";
      world.listedAfterSeconds = 45;
    },
    meanwhile: nothing,
    outcome: "recovered",
  },
  {
    history: "sent, and never created",
    begins: ({ world }) => void (world.creation = "does not arrive"),
    meanwhile: nothing,
    outcome: "provider-failure",
  },
  {
    history: "it never opened, and the answer of its end was lost",
    begins: ({ world }) => {
      world.bootSeconds = Number.POSITIVE_INFINITY;
      world.end = "its answer is lost";
    },
    meanwhile: nothing,
    outcome: "not-operable",
  },
  {
    history: "it stopped by itself, and is erased",
    begins: nothing,
    meanwhile: stop,
    outcome: "vanished",
  },
  {
    history: "used, and both protections go away",
    begins: nothing,
    meanwhile: use,
    outcome: "vanished",
  },
  {
    history: "it stopped by itself in use, and both protections go away",
    begins: nothing,
    meanwhile: async (place, process) => {
      await use(place, process);
      stop(place);
    },
    outcome: "vanished",
  },
  {
    history: "used, its progress cannot be kept, and the team gives it up",
    begins: nothing,
    meanwhile: giveUp,
    outcome: "vanished",
  },
])("a fall, and the account ends empty: $history", ({ begins, meanwhile, outcome }) => {
  function begin() {
    const place = installation();
    begins(place);
    return place;
  }

  test("after each write", async () => {
    const whole = begin();
    await live(whole, meanwhile);
    isEmpty(whole);
    expect(whole.kept.get("S1")!.outcome).toBe(outcome);

    for (let last = 0; last < whole.writes.done; last += 1) {
      const place = begin();
      place.writes.last = last;
      await expect(live(place, meanwhile), `after ${last} writes`).rejects.toThrow(
        "the process fell",
      );
      const before = place.kept.get("S1");
      Object.assign(place.writes, endless());
      await live(place, meanwhile);
      isEmpty(place);
      if (before) isKept(before, place.kept.get("S1")!);
    }
  });

  test("again and again, every 3 writes", async () => {
    const place = begin();
    for (let falls = 0; ; falls += 1) {
      place.writes.last = place.writes.done + 3;
      const before = place.kept.get("S1");
      const hasFallen = await live(place, meanwhile).then(
        () => false,
        (error: Error) => {
          expect(error.message).toBe("the process fell");
          return true;
        },
      );
      const after = place.kept.get("S1");
      if (before) isKept(before, after!);
      if (!hasFallen) break;
      expect(falls).toBeLessThan(20);
    }
    isEmpty(place);
  });
});
