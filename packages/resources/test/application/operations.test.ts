import { expect, test } from "vitest";
import { c1, during, r1, requested, s1 } from "./installation.ts";

const S1 = { resource: "S1" };
const day = 24 * 60 * 60_000;
const refused = { kind: "refused", reason: { code: "not-usable" } };

/** `r1` was offered, and nothing reached it yet. */
async function offered() {
  const place = await requested();
  await place.round();
  await place.round();
  await place.round();
  expect(await place.sandboxes.request(r1)).toMatchObject({ kind: "ready" });
  return { ...place, machine: place.world.instances.get("i-1")! };
}

test("the first operation is recorded before it leaves, and from there on the end of the slot does not end the sandbox", async () => {
  const place = await offered();
  const { machine, kept, operation, slots } = place;
  during(machine.program.link, "run", async () => {
    expect(kept.get("S1")).toMatchObject({ isUsed: true });
    await slots.end(s1);
  });
  expect(await operation.run(c1)).toMatchObject({ kind: "finished" });
  const before = place.writes.done;
  // It still takes the ones of who has to keep what is inside.
  expect(await operation.run({ ...c1, id: "c2" })).toMatchObject({ kind: "finished" });
  expect(place.writes.done).toBe(before);
  await place.clock.advance(day);
  expect(place.due()).toEqual([]);
  expect(machine).toMatchObject({ state: "running", program: { commands: ["c1", "c2"] } });
});

test("a fall between the record and the operation: the sandbox counts as used", async () => {
  const place = await offered();
  const { machine } = place;
  during(machine.program.link, "run", () => {
    throw new Error("the process fell");
  });
  await expect(place.operation.run(c1)).rejects.toThrow("the process fell");
  expect(machine.program.commands).toEqual([]);
  const process = place.create();
  await process.slots.end(s1);
  await place.clock.advance(day);
  expect(process.due()).toEqual([]);
  expect(machine.state).toBe("running");
});

test("its slot ends while the key is read: nothing is sent, and the sandbox ends", async () => {
  const place = await offered();
  const { machine, neighbors, operation, slots } = place;
  during(neighbors.sandboxProviders, "current", () => slots.end(s1));
  expect(await operation.run(c1)).toMatchObject(refused);
  expect(machine.program.commands).toEqual([]);
  await place.round();
  expect(machine.state).toBe("deleted");
});

test("it is ready, and its owner was not told yet: `refused`", async () => {
  const place = await requested();
  await place.round();
  await place.round();
  expect(place.kept.get("S1")).toMatchObject({ isReady: true, isOffered: false });
  expect(await place.operation.run(c1)).toMatchObject(refused);
});

test("the sandbox is gone, and its provider left the Configuration: `refused`", async () => {
  const { machine, situation, operation, neighbors } = await offered();
  machine.state = "deleted";
  expect(await situation.verify(S1)).toEqual({ kind: "ceased" });
  neighbors.sandboxProviders.values = { providers: [] };
  expect(await operation.run(c1)).toMatchObject(refused);
});

test("without the key nothing is sent: `unreachable`, and the sandbox was not used", async () => {
  const { machine, keys, kept, silences, operation } = await offered();
  keys.clear();
  expect(await operation.run(c1)).toEqual({ kind: "unreachable" });
  expect(silences).toEqual(["the file of the key is missing or not private"]);
  expect(machine.program.commands).toEqual([]);
  expect(kept.get("S1")).toMatchObject({ isUsed: false });
});

test("why it is unreachable goes only to the log", async () => {
  const { machine, silences, operation } = await offered();
  machine.program.isOutOfReach = true;
  expect(await operation.run(c1)).toEqual({ kind: "unreachable" });
  expect(silences).toEqual(["the connection fell"]);
});
