import { expect, test, vi } from "vitest";
import { markedKey } from "../doubles/provider-world.ts";
import { endless } from "../doubles/writes.ts";
import { during, type Place, r1, requested, s1 } from "./installation.ts";

const second = 1000;
const minute = 60 * second;
const ask = (id = "1-c1") => ({ command: { id, author: "ana" }, resource: "S1" });
const accepted = { kind: "accepted" };

type Requested = Awaited<ReturnType<typeof requested>>;
const names = ({ due }: Pick<Requested, "due">) => due().map(({ name }) => name);
const run = async (place: Pick<Requested, "due">, name: string) =>
  await place
    .due()
    .find((operation) => operation.name === name)!
    .run();

/** `r1` was offered, and commands ran there. */
async function used() {
  const place = await requested();
  await place.round();
  await place.round();
  expect(await place.sandboxes.request(r1)).toMatchObject({ kind: "ready" });
  place.kept.set("S1", { ...place.kept.get("S1")!, isUsed: true });
  return place;
}

/** Nobody uses it any more, and the provider refuses to end it. */
async function refused() {
  const place = await used();
  place.world.end = "refused";
  await place.sandboxes.releaseUse({ resource: "S1" });
  await place.preservation.release({ resource: "S1" });
  await place.round();
  expect(place.world.ends).toHaveLength(1);
  return place;
}

/** The creation got no answer, and the first look did not find it. */
async function uncertain() {
  const place = await requested();
  place.world.creation = "its answer is lost";
  place.world.listedAfterSeconds = 120;
  await place.round();
  await place.clock.advance(10 * second);
  await place.round();
  expect(place.world.searches).toHaveLength(1);
  return place;
}

test("one that runs is read once, and nothing else is asked of it", async () => {
  const place = await used();
  const link = vi.spyOn(place.world.provider, "link");
  const before = place.kept.get("S1");
  expect(await place.acts.verifyAgain(ask())).toEqual(accepted);
  expect(place.hurried).toEqual(["S1"]);
  expect(names(place)).toEqual(["check"]);
  expect(await place.situation.read({ resource: "S1" })).toEqual({ kind: "alive" });
  await run(place, "check");
  expect(place.world.readings).toHaveLength(1);
  expect(place.kept.get("S1")).toEqual(before);
  expect(link).not.toHaveBeenCalled();
  expect(names(place)).toEqual([]);
});

test("one that is gone: the reading proves it", async () => {
  const place = await used();
  place.world.instances.get("i-1")!.state = "deleted";
  await place.acts.verifyAgain(ask());
  await place.round();
  expect(await place.situation.read({ resource: "S1" })).toEqual({ kind: "ceased" });
  expect(await place.acts.verifyAgain(ask("1-c2"))).toEqual({ kind: "already-settled" });
});

test.each<{ what: string; happens: (place: Place) => unknown }>([
  { what: "the provider is silent", happens: ({ world }) => void (world.isDown = true) },
  {
    what: "the reading fails",
    happens: ({ world }) => vi.spyOn(world.provider, "read").mockResolvedValue("failed"),
  },
])("$what: the Factory does not know any more, and goes on looking", async ({ happens }) => {
  const place = await used();
  happens(place);
  await place.acts.verifyAgain(ask());
  await place.round();
  expect(await place.situation.read({ resource: "S1" })).toEqual({ kind: "verifying" });
  expect(names(place)).toEqual([]);
  await place.clock.advance(10 * second);
  expect(names(place)).toEqual(["read-life"]);
});

test.each<{ problem: string; happens: (place: Place) => unknown }>([
  { problem: "key-missing", happens: ({ keys }) => keys.clear() },
  { problem: "key-refused", happens: ({ world }) => world.projects.clear() },
  {
    problem: "other-account",
    happens: ({ world }) => world.projects.set(markedKey, "prj_999"),
  },
])("$problem: the reading waits for a key", async ({ problem, happens }) => {
  const place = await used();
  const { keys, world } = place;
  happens(place);
  await place.acts.verifyAgain(ask());
  expect(await place.round()).toEqual([{ waitSeconds: 60 }]);
  expect(place.kept.get("S1")).toMatchObject({ waiting: problem });
  expect(await place.situation.read({ resource: "S1" })).toEqual({ kind: "verifying" });

  await place.clock.advance(minute);
  keys.set("lizard-key", markedKey);
  world.projects.set(markedKey, "prj_123");
  await run(place, "check");
  expect(world.readings).toHaveLength(1);
  expect(place.kept.get("S1")).toMatchObject({ waiting: null, looks: null });
  expect(names(place)).toEqual([]);
});

test("the sending that is due with the reading is not lost, nor made by it", async () => {
  const place = await refused();
  const { world, clock } = place;
  await clock.advance(5 * minute);
  await place.acts.verifyAgain(ask());
  expect(names(place)).toEqual(["check", "end"]);
  await run(place, "check");
  expect(world.ends).toHaveLength(1);
  expect(names(place)).toEqual(["end"]);
  await run(place, "end");
  expect(world.ends).toHaveLength(2);
});

test("while an end cannot leave, a reading does not send it", async () => {
  const place = await used();
  place.keys.clear();
  await place.sandboxes.releaseUse({ resource: "S1" });
  await place.preservation.release({ resource: "S1" });
  await place.round();
  await place.clock.advance(minute);
  place.keys.set("lizard-key", markedKey);
  await place.acts.verifyAgain(ask());
  await run(place, "check");
  expect(place.world.readings).toHaveLength(1);
  expect(place.world.ends).toEqual([]);
  expect(place.kept.get("S1")).toMatchObject({ waiting: null, check: null });
});

test("what was just born may not be visible, and the reading waits for its first 10 seconds", async () => {
  const place = await requested();
  await place.round();
  await place.slots.end(s1);
  expect(await place.acts.verifyAgain(ask())).toEqual(accepted);
  expect(place.hurried).toEqual([]);
  expect(names(place)).toEqual(["end"]);
  await place.round();
  await place.clock.advance(10 * second);
  expect(names(place)).toEqual(["check", "end"]);
});

test("a creation that the provider refuses is not hurried, and is read when it is there", async () => {
  const place = await requested();
  place.world.creation = "limit";
  await place.round();
  expect(await place.acts.verifyAgain(ask())).toEqual(accepted);
  expect(place.hurried).toEqual([]);
  expect(names(place)).toEqual(["create"]);

  place.world.creation = "works";
  await place.round();
  expect(names(place)).toEqual(["open"]);
  await place.round();
  expect(names(place)).toEqual(["check"]);
  await place.round();
  expect(place.world.readings).toHaveLength(1);
  expect(names(place)).toEqual([]);
});

test("a creation on its way is not hurried", async () => {
  const place = await requested();
  during(place.world.provider, "create", () => place.acts.verifyAgain(ask()));
  place.world.creation = "limit";
  expect(await place.round()).toEqual([{ waitSeconds: 60 }]);
  expect(place.hurried).toEqual([]);
});

test("a creation without an answer is looked for, and is never sent again", async () => {
  const place = await uncertain();
  const { world, clock } = place;
  const { looks } = place.kept.get("S1")!;
  await place.acts.verifyAgain(ask());
  expect(place.hurried).toEqual(["S1"]);
  await place.round();
  expect(world.searches).toHaveLength(2);
  expect(place.kept.get("S1")).toMatchObject({ looks, check: null, outcome: null });

  await clock.advance(120 * second);
  await place.acts.verifyAgain(ask("1-c2"));
  await run(place, "check");
  expect(place.kept.get("S1")).toMatchObject({ instance: "i-1", check: null });
  expect(world.received).toHaveLength(1);
});

test("the key sees another account: a creation without an answer is still uncertain", async () => {
  const place = await uncertain();
  const { looks } = place.kept.get("S1")!;
  place.world.projects.set(markedKey, "prj_999");
  await place.acts.verifyAgain(ask());
  await place.round();
  const current = { waiting: "other-account", looks, outcome: null };
  expect(place.kept.get("S1")).toMatchObject(current);
  expect(place.world.searches).toHaveLength(1);
  expect(names(place)).toEqual(["check"]);
});

test("asked again while it is read: that reading may be too old, and there is another one", async () => {
  const place = await used();
  during(place.world.provider, "read", async () => {
    await place.clock.advance(second);
    await place.acts.verifyAgain(ask("1-c2"));
  });
  await place.acts.verifyAgain(ask());
  await run(place, "check");
  expect(names(place)).toEqual(["check"]);
  await run(place, "check");
  expect(names(place)).toEqual([]);
  expect(place.world.readings).toHaveLength(2);
});

test("it ends while it is read: a machine that is gone is over all the same", async () => {
  const place = await used();
  during(place.world.provider, "read", async () => {
    await place.sandboxes.releaseUse({ resource: "S1" });
    await place.preservation.release({ resource: "S1" });
    place.world.instances.get("i-1")!.state = "deleted";
  });
  await place.acts.verifyAgain(ask());
  await run(place, "check");
  expect(place.kept.get("S1")).toMatchObject({ cessation: "absent", outcome: "vanished" });
});

test("a fall after each write: the same command has the same answer, and one reading is recorded", async () => {
  async function live(place: Awaited<ReturnType<typeof refused>>) {
    const process = place.create();
    const answer = await process.acts.verifyAgain(ask());
    for (let turns = 0; turns < 3; turns += 1) {
      if (names(process).includes("check")) await run(process, "check");
    }
    return answer;
  }
  async function begin() {
    const place = await refused();
    await place.clock.advance(minute);
    place.writes.done = 0;
    return place;
  }
  const whole = await begin();
  expect(await live(whole)).toEqual(accepted);
  expect(whole.writes.done).toBe(2);
  const after = whole.kept.get("S1");
  for (let last = 0; last < whole.writes.done; last += 1) {
    const place = await begin();
    place.writes.last = last;
    await expect(live(place)).rejects.toThrow("the process fell");
    Object.assign(place.writes, endless());
    expect(await live(place)).toEqual(accepted);
    // The one whose record was lost is made again, and nothing is sent.
    expect(place.world.readings).toHaveLength(1);
    expect(place.world.ends).toHaveLength(1);
    expect(place.kept.get("S1")).toEqual(after);
    expect(await live(place)).toEqual(accepted);
    expect(place.world.readings).toHaveLength(1);
  }
});
