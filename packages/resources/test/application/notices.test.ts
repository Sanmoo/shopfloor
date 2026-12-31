import { describe, expect, test } from "vitest";
import { endless } from "../doubles/writes.ts";
import { during, installation, r1, requested, s1 } from "./installation.ts";

const S1 = { resource: "S1" };
const names = (operations: readonly { readonly name: string }[]) =>
  operations.map(({ name }) => name);

test("nothing is told while it is created, both are told that it opened, and nothing more while it runs", async () => {
  const { heard, neighbors, clock, notices, round } = await requested();
  expect(notices()).toEqual([]);
  await round();
  expect(notices()).toEqual([]);
  await round();
  expect(names(notices())).toEqual(["tell-execution", "tell-engineering"]);
  await round();
  expect(heard).toEqual({ execution: ["open"], engineering: ["open"] });
  expect(neighbors.resourceChanges.execution.received).toEqual([r1.owner]);
  await clock.advance(24 * 60 * 60_000);
  expect(notices()).toEqual([]);
});

test("it stops while they are told that it opened: they are told again", async () => {
  const { heard, neighbors, world, situation, notices, round } = await requested();
  await round();
  await round();
  during(neighbors.resourceChanges.execution, "changed", async () => {
    world.instances.get("i-1")!.state = "deleted";
    expect(await situation.verify(S1)).toEqual({ kind: "ceased" });
  });
  await notices()[0]!.run();
  expect(notices().map(({ name, mark }) => [name, mark])).toEqual([
    ["tell-execution", "over"],
    ["tell-engineering", "over"],
  ]);
  await round();
  expect(notices()).toEqual([]);
  expect(heard).toEqual({ execution: ["over", "over"], engineering: ["over"] });
});

test("a fall after the answer, and before its record: that one is told again", async () => {
  const place = await requested();
  const { heard, neighbors, writes, round, create } = place;
  await round();
  await round();
  during(neighbors.resourceChanges.engineering, "changed", () => {
    writes.last = writes.done;
  });
  await expect(round()).rejects.toThrow("the process fell");
  Object.assign(writes, endless());
  const restarted = create();
  restarted.recover();
  expect(names(restarted.notices())).toEqual(["tell-engineering"]);
  await restarted.notices()[0]!.run();
  expect(restarted.notices()).toEqual([]);
  expect(heard).toEqual({ execution: ["open"], engineering: ["open", "open"] });
});

describe("nobody knows whether it still runs, and it does", () => {
  const second = 1000;
  /** Both were told that it opened, and then the provider is silent, and somebody asks about it. */
  async function silent() {
    const place = await requested();
    for (let turn = 0; turn < 3; turn += 1) await place.round();
    place.heard.execution.length = 0;
    place.heard.engineering.length = 0;
    const { program } = place.world.instances.get("i-1")!;
    async function lose() {
      place.world.isDown = true;
      expect(await place.situation.verify(S1)).toEqual({ kind: "verifying" });
      place.world.isDown = false;
    }
    await lose();
    return { ...place, program, lose };
  }
  const twice = (...facts: string[]) => ({ execution: facts, engineering: facts });

  test("both are told once, with its program already running", async () => {
    const { heard, neighbors, clock, program, notices, round } = await silent();
    program.restartMachine();
    during(neighbors.resourceChanges.execution, "changed", async () => {
      expect(await program.link.hello()).toMatchObject({ kind: "ready" });
    });
    expect(notices()).toEqual([]);
    await clock.advance(10 * second);
    await round();
    expect(heard).toEqual(twice());
    await round();
    expect(heard).toEqual(twice("open/1"));
    await clock.advance(24 * 60 * 60 * second);
    expect(notices()).toEqual([]);
  });

  test("who asks finds out first, and both are told; to ask again tells nobody", async () => {
    const { heard, program, situation, notices, round } = await silent();
    during(program.link, "start", () => expect(notices()).toEqual([]));
    expect(await situation.verify(S1)).toEqual({ kind: "alive" });
    await round();
    await Promise.all([situation.verify(S1), situation.verify(S1)]);
    await round();
    expect(heard).toEqual(twice("open/1"));
  });

  test("the reading that the team asked for finds out: its program runs, and both are told", async () => {
    const { heard, acts, program, round } = await silent();
    program.restartMachine();
    const command = { id: "1-c1", author: "ana" };
    await acts.verifyAgain({ command, resource: "S1" });
    await round();
    expect(await program.link.hello()).toMatchObject({ kind: "ready" });
    await round();
    expect(heard).toEqual(twice("open/1"));
  });

  test("it goes and comes back while they are told: they are told once more", async () => {
    const { heard, neighbors, situation, lose, notices, round } = await silent();
    await situation.verify(S1);
    during(neighbors.resourceChanges.execution, "changed", async () => {
      await lose();
      await situation.verify(S1);
    });
    await notices()[0]!.run();
    expect(notices().map(({ name, mark }) => [name, mark])).toEqual([
      ["tell-execution", "open/2"],
      ["tell-engineering", "open/2"],
    ]);
    await round();
    expect(notices()).toEqual([]);
    expect(heard).toEqual({ execution: ["open/2", "open/2"], engineering: ["open/2"] });
  });

  test("a fall before they are told: they are told after the start", async () => {
    const { heard, situation, create } = await silent();
    await situation.verify(S1);
    const restarted = create();
    restarted.recover();
    await restarted.round();
    expect(heard).toEqual(twice("open/1"));
  });

  test("its program does not start: both are told all the same, and nobody waits for it for more than 30 seconds", async () => {
    const { heard, program, clock, situation, lose, round } = await silent();
    program.link.start = () => Promise.withResolvers<never>().promise;
    for (const [fact, findOut] of [
      ["open/1", () => situation.verify(S1)],
      ["open/2", round],
    ] as const) {
      if (fact === "open/2") await lose();
      await clock.advance(10 * second);
      let isOver = false;
      const over = findOut().then(() => (isOver = true));
      await clock.advance(30 * second - 1);
      expect(isOver).toBe(false);
      await clock.advance(1);
      await over;
      expect(await situation.read(S1)).toEqual({ kind: "alive" });
      await round();
      expect(heard.engineering.at(-1)).toBe(fact);
    }
  });
});

describe("what was read says `alive`, and the network falls while its program starts", () => {
  const second = 1000;
  async function used() {
    const place = await requested();
    for (let turn = 0; turn < 3; turn += 1) await place.round();
    const machine = place.world.instances.get("i-1")!;
    /** The next start answers only at the end of its time, and until then nothing answers any more. */
    const fallAtStart = () =>
      during(machine.program.link, "start", async () => {
        place.world.isDown = true;
        machine.program.isOutOfReach = true;
        await place.clock.sleep(20 * second);
      });
    return { ...place, machine, fallAtStart };
  }

  test("who asks after it says `verifying`, and the one that read before does not take it back", async () => {
    const { world, machine, fallAtStart, situation, clock, notices, round } = await used();
    fallAtStart();
    const before = situation.verify(S1);
    await clock.advance(second);
    expect(await situation.verify(S1)).toEqual({ kind: "verifying" });
    await clock.advance(20 * second);
    expect(await before).toEqual({ kind: "verifying" });
    expect(notices()).toEqual([]);
    // Somebody goes on looking.
    machine.state = "deleted";
    world.isDown = false;
    await clock.advance(60 * second);
    await round();
    expect(await situation.read(S1)).toEqual({ kind: "ceased" });
  });

  test.each(["the loop", "the team"])(
    "%s was looking: nobody hears that it came back",
    async (who) => {
      const { world, machine, fallAtStart, situation, acts, clock, notices, round } = await used();
      world.isDown = true;
      await situation.verify(S1);
      world.isDown = false;
      fallAtStart();
      if (who === "the loop") await clock.advance(10 * second);
      else await acts.verifyAgain({ command: { id: "1-c1", author: "ana" }, resource: "S1" });
      const looking = round();
      await clock.advance(20 * second);
      await looking;
      expect(notices()).toEqual([]);
      expect(await situation.read(S1)).toEqual({ kind: "verifying" });
      world.isDown = false;
      machine.program.isOutOfReach = false;
      await clock.advance(60 * second);
      await round();
      expect(notices().map(({ mark }) => mark)).toEqual(["open/1", "open/1"]);
    },
  );
});

test("it is read late, and its program does not start: who asks hears that it runs in 30 seconds", async () => {
  const { world, clock, situation, round } = await requested();
  for (let turn = 0; turn < 3; turn += 1) await round();
  during(world.provider, "read", () => clock.sleep(5000));
  world.instances.get("i-1")!.program.link.start = () => Promise.withResolvers<never>().promise;
  const asked = situation.verify(S1);
  await clock.advance(30_000);
  expect(await asked).toEqual({ kind: "alive" });
});

test("the key goes away before its program starts: it waits for the key", async () => {
  const { world, keys, clock, situation, notices, round } = await requested();
  for (let turn = 0; turn < 3; turn += 1) await round();
  world.isDown = true;
  await situation.verify(S1);
  world.isDown = false;
  during(world.provider, "read", () => keys.clear());
  await clock.advance(10_000);
  expect(await round()).toEqual([{ waitSeconds: 60 }]);
  expect(notices()).toEqual([]);
});

test("while it is read, and runs, nobody has a reason to stop using it", async () => {
  const { world, situation, notices, round } = await requested();
  for (let turn = 0; turn < 3; turn += 1) await round();
  during(world.provider, "read", async () => {
    expect(await situation.read(S1)).toEqual({ kind: "alive" });
  });
  expect(await situation.verify(S1)).toEqual({ kind: "alive" });
  expect(notices()).toEqual([]);
});

test("one that ends without being offered is told, also when nothing was sent", async () => {
  const { heard, slots, notices, round } = await requested();
  expect(await slots.end(s1)).toEqual({ kind: "ended" });
  await round();
  expect(notices()).toEqual([]);
  expect(heard).toEqual({ execution: ["over"], engineering: ["over"] });
});

test("the end is told when it is proved, and not when it begins", async () => {
  const place = await requested();
  const { heard, slots, clock, notices, round } = place;
  for (let turn = 0; turn < 3; turn += 1) await round();
  await slots.end(s1);
  await round();
  expect(notices()).toEqual([]);
  await clock.advance(10_000);
  await round();
  await round();
  expect(heard).toEqual({ execution: ["open", "over"], engineering: ["open", "over"] });
});

test("the owner that is told is the one of the sandbox", async () => {
  const place = installation();
  const w2 = { type: "work", unit: "W2" } as const;
  place.allocations.set("s1", {
    id: "s1",
    owner: w2,
    provider: "main",
    state: "granted",
    since: "2026-12-28T09:00:00.000Z",
  });
  const { sandboxes, round } = place.create();
  await sandboxes.request({ ...r1, owner: w2 });
  for (let turn = 0; turn < 3; turn += 1) await round();
  expect(place.neighbors.resourceChanges.engineering.received).toEqual([w2]);
});
