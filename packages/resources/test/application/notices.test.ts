import { expect, test } from "vitest";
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
  await restarted.round();
  expect(restarted.notices()).toEqual([]);
  expect(heard).toEqual({ execution: ["open"], engineering: ["open", "open"] });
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
