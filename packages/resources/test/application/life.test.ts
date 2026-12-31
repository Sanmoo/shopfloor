import { describe, expect, test, vi } from "vitest";
import type { Resource } from "../../src/domain/resource.ts";
import { markedKey } from "../doubles/provider-world.ts";
import { endless } from "../doubles/writes.ts";
import { during, type Place, r1, requested, s1 } from "./installation.ts";

const second = 1000;
const minute = 60 * second;
const S1 = { resource: "S1" };

/** `r1` was offered at 10:00:00, and commands ran there. */
async function used() {
  const place = await requested();
  await place.round();
  await place.round();
  expect(await place.sandboxes.request(r1)).toMatchObject({ kind: "ready" });
  place.kept.set("S1", { ...place.kept.get("S1")!, isUsed: true });
  return place;
}
type Used = Awaited<ReturnType<typeof used>>;

const machineOf = ({ world }: Pick<Place, "world">) => world.instances.get("i-1")!;
const slotOf = ({ allocations }: Pick<Place, "allocations">) => allocations.get("s1")!.state;
const names = ({ due }: Pick<Used, "due">) => due().map(({ name }) => name);

test("one that runs: `alive`, and nothing else is due", async () => {
  const place = await used();
  expect(await place.situation.read(S1)).toEqual({ kind: "alive" });
  expect(place.world.readings).toEqual([]);
  expect(await place.situation.verify(S1)).toEqual({ kind: "alive" });
  expect(place.world.readings).toHaveLength(1);
  await place.clock.advance(24 * 60 * minute);
  expect(place.due()).toEqual([]);
});

test("a machine that the provider started again answers again", async () => {
  const place = await used();
  const { program } = machineOf(place);
  program.restartMachine();
  expect(await program.link.hello()).toMatchObject({ kind: "unreachable" });
  expect(await place.situation.verify(S1)).toEqual({ kind: "alive" });
  expect(await program.link.hello()).toMatchObject({ kind: "ready" });
});

test("it runs, and its program does not start: `alive`, with the reason in the log", async () => {
  const place = await used();
  machineOf(place).program.isOutOfReach = true;
  expect(await place.situation.verify(S1)).toEqual({ kind: "alive" });
  expect(place.silences).toEqual(["the connection fell"]);
});

test("the key goes away after the reading: it is still `alive`", async () => {
  const place = await used();
  const { world, keys, situation } = place;
  during(world.provider, "read", () => keys.clear());
  expect(await situation.verify(S1)).toEqual({ kind: "alive" });
  expect(place.silences).toEqual([]);
});

describe.each(["stopped", "deleted"] as const)("the machine is %s, and nobody asked", (state) => {
  test("in use: the protections stay open, and the slot stays taken", async () => {
    const place = await used();
    machineOf(place).state = state;
    const link = vi.spyOn(place.world.provider, "link");
    expect(await place.situation.verify(S1)).toEqual({ kind: "ceased" });
    expect(link).not.toHaveBeenCalled();
    expect(place.kept.get("S1")).toMatchObject({ openProtections: ["use", "preservation"] });
    const vanished = { kind: "failed", reason: { code: "vanished" } };
    expect(await place.sandboxes.request(r1)).toMatchObject(vanished);
    expect(await place.slots.end(s1)).toEqual({ kind: "ending" });
    await place.clock.advance(24 * 60 * minute);
    expect(place.due()).toEqual([]);
    expect(slotOf(place)).toBe("ending");
    expect(await place.situation.verify(S1)).toEqual({ kind: "ceased" });
    expect(place.world.readings).toHaveLength(1);
    expect(place.world.ends).toEqual([]);
  });

  test("without use: the end of the slot frees it, and what is left is erased", async () => {
    const place = await used();
    place.kept.set("S1", { ...place.kept.get("S1")!, isUsed: false });
    machineOf(place).state = state;
    await place.situation.verify(S1);
    expect(await place.slots.end(s1)).toEqual({ kind: "ended" });
    await place.round();
    expect(place.due()).toEqual([]);
    expect(place.world.ends).toHaveLength(state === "stopped" ? 1 : 0);
    expect(machineOf(place).state).toBe("deleted");
    expect(place.kept.get("S1")!.outcome).toBe("vanished");
  });
});

test("a fall in the end of the slot of one that vanished: the loop frees it, and nobody asks again", async () => {
  const place = await used();
  const { kept, writes, create } = place;
  kept.set("S1", { ...kept.get("S1")!, isUsed: false });
  machineOf(place).state = "stopped";
  await place.situation.verify(S1);
  writes.last = writes.done + 1;
  await expect(place.slots.end(s1)).rejects.toThrow("the process fell");
  Object.assign(writes, endless());
  const restarted = create();
  restarted.recover();
  await restarted.round();
  await restarted.round();
  expect(slotOf(place)).toBe("ended");
  expect(machineOf(place).state).toBe("deleted");
});

describe("what does not say whether it runs", () => {
  test.each<{ what: string; happens: (place: Place) => unknown; waiting: Resource["waiting"] }>([
    {
      what: "the key sees another account",
      happens: ({ world }) => world.projects.set(markedKey, "prj_999"),
      waiting: "other-account",
    },
    {
      what: "the key is refused",
      happens: ({ world }) => world.projects.clear(),
      waiting: "key-refused",
    },
    { what: "there is no key", happens: ({ keys }) => keys.clear(), waiting: "key-missing" },
    {
      what: "the provider is silent",
      happens: ({ world }) => void (world.isDown = true),
      waiting: null,
    },
    {
      what: "the key becomes of another account just before the reading",
      happens: ({ world }) =>
        during(world.provider, "read", () => world.projects.set(markedKey, "prj_999")),
      waiting: null,
    },
  ])("$what: `verifying`, and it goes on alone", async ({ happens, waiting }) => {
    const place = await used();
    const { world, keys, kept, clock, round, situation } = place;
    machineOf(place).state = "deleted";
    happens(place);
    expect(await situation.verify(S1)).toEqual({ kind: "verifying" });
    expect(await situation.read(S1)).toEqual({ kind: "verifying" });
    expect(kept.get("S1")).toMatchObject({ waiting, outcome: null });

    world.isDown = false;
    world.projects.set(markedKey, "prj_123");
    keys.set("lizard-key", markedKey);
    await clock.advance(10 * second - 1);
    expect(place.due()).toEqual([]);
    await clock.advance(1);
    await round();
    expect(await situation.read(S1)).toEqual({ kind: "ceased" });
    expect(kept.get("S1")).toMatchObject({ waiting: null, cessation: "absent" });
  });
});

test("a provider that does not answer: `verifying` in 30 seconds, and what it says later counts", async () => {
  const { world, clock, situation } = await used();
  const answer = Promise.withResolvers<"alive">();
  vi.spyOn(world.provider, "read").mockReturnValueOnce(answer.promise);
  let said: unknown;
  const verified = situation.verify(S1).then((kind) => (said = kind));
  await clock.advance(30 * second - 1);
  expect(said).toBeUndefined();
  await clock.advance(1);
  expect(await verified).toEqual({ kind: "verifying" });
  answer.resolve("alive");
  await clock.advance(0);
  expect(await situation.read(S1)).toEqual({ kind: "alive" });
});

test("to ask again does not put off the next look, nor begin the series again", async () => {
  const { world, kept, clock, situation, round } = await used();
  world.isDown = true;
  await situation.verify(S1);
  for (let passed = 0; passed < 11; passed += 1) {
    await clock.advance(minute);
    await round();
  }
  const { looks } = kept.get("S1")!;
  expect(looks).toMatchObject({
    since: "2026-12-28T10:00:00.000Z",
    nextAt: "2026-12-28T10:40:00.000Z",
  });
  await situation.verify(S1);
  await situation.verify(S1);
  expect(kept.get("S1")!.looks).toEqual(looks);
});

describe("after a start", () => {
  test("the life of every open sandbox is read, and only of those", async () => {
    const place = await used();
    const { world, create, situation } = place;
    const restarted = create();
    restarted.recover();
    expect(await situation.read(S1)).toEqual({ kind: "verifying" });
    expect(names(restarted)).toEqual(["read-life"]);
    await restarted.round();
    expect(world.readings).toHaveLength(1);
    expect(await situation.read(S1)).toEqual({ kind: "alive" });
    expect(restarted.due()).toEqual([]);
    // What somebody lost with the Controller may be done now.
    expect(restarted.notices().map(({ mark }) => mark)).toEqual(["open/1", "open/1"]);
  });

  test("a reading that fails waits for the next look", async () => {
    const { world, clock, create } = await used();
    const restarted = create();
    restarted.recover();
    during(world.provider, "read", () => void (world.isDown = true));
    await restarted.round();
    world.isDown = false;
    expect(restarted.due()).toEqual([]);
    await clock.advance(10 * second);
    expect(names(restarted)).toEqual(["read-life"]);
  });

  test("the series goes on from where it was, and a look whose time passed is made once", async () => {
    const { world, clock, create, situation, round } = await used();
    world.isDown = true;
    await situation.verify(S1);
    await clock.advance(10 * second);
    await round();
    await clock.advance(3 * minute);
    const restarted = create();
    restarted.recover();
    world.accounts.length = 0;
    await restarted.round();
    await restarted.round();
    expect(world.accounts).toEqual(["2026-12-28T10:03:10.000Z"]);
  });

  test("records that cannot be read now do not pass for damaged ones", async () => {
    const { kept, create } = await used();
    vi.spyOn(kept, "get").mockImplementationOnce(() => {
      throw new Error("disk I/O error");
    });
    expect(() => create().recover()).toThrow("disk I/O error");
  });

  test("one that is ending, or is not open yet, goes on as it was", async () => {
    const place = await requested();
    await place.round();
    const restarted = place.create();
    restarted.recover();
    expect(names(restarted)).toEqual(["open"]);
    await restarted.slots.end(s1);
    restarted.recover();
    expect(names(restarted)).toEqual(["end"]);
    expect(await restarted.situation.verify(S1)).toEqual({ kind: "verifying" });
    expect(place.world.readings).toEqual([]);
  });
});

test("its end begins while its life is read: what was read does not matter any more", async () => {
  const place = await used();
  place.kept.set("S1", { ...place.kept.get("S1")!, isUsed: false });
  during(place.world.provider, "read", () => place.slots.end(s1));
  expect(await place.situation.verify(S1)).toEqual({ kind: "verifying" });
  expect(names(place)).toEqual(["end"]);
});

test.each(["account", "read"] as const)(
  "its end begins, and then the answer to `%s` fails: the end does not wait for that",
  async (question) => {
    const place = await used();
    const { world, kept, slots, situation } = place;
    kept.set("S1", { ...kept.get("S1")!, isUsed: false });
    during(world.provider, question, async () => {
      await slots.end(s1);
      world.isDown = true;
    });
    expect(await situation.verify(S1)).toEqual({ kind: "verifying" });
    expect(names(place)).toEqual(["end"]);
  },
);

test("a reading that proves nothing is `verifying`, also if one that began before says `alive`", async () => {
  const place = await used();
  const { world, clock, situation, round } = place;
  const before = Promise.withResolvers<"alive">();
  const after = Promise.withResolvers<"failed">();
  vi.spyOn(world.provider, "read")
    .mockReturnValueOnce(before.promise)
    .mockReturnValueOnce(after.promise);
  const [one, other] = [situation.verify(S1), situation.verify(S1)];
  before.resolve("alive");
  expect(await one).toEqual({ kind: "alive" });
  machineOf(place).state = "deleted";
  after.resolve("failed");
  expect(await other).toEqual({ kind: "verifying" });
  await clock.advance(10 * second);
  await round();
  expect(await situation.read(S1)).toEqual({ kind: "ceased" });
});

test("asked twice at the same time, with the loop, it is one answer", async () => {
  const place = await used();
  const restarted = place.create();
  restarted.recover();
  machineOf(place).state = "deleted";
  const { situation, round } = restarted;
  const [one, other] = await Promise.all([situation.verify(S1), situation.verify(S1), round()]);
  expect([one, other]).toEqual([{ kind: "ceased" }, { kind: "ceased" }]);
});

test("a sandbox that never existed is a defect of who asks", async () => {
  const { situation } = await used();
  await expect(situation.read({ resource: "S9" })).rejects.toThrow("there was never a sandbox S9");
  await expect(situation.verify({ resource: "S9" })).rejects.toThrow("there was never a sandbox");
});
