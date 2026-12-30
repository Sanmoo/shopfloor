import { expect, test } from "vitest";
import {
  resourceChangesContractTests,
  resourceChangesStandIn,
} from "../../api-test/resource-changes.ts";
import { offered, owner, r1, requested, s1 } from "./resources.ts";

resourceChangesContractTests("stand-in", async () => {
  const resourceChanges = resourceChangesStandIn();
  let hasCeased = false;
  return {
    open: async () => resourceChanges,
    owner,
    cease: () => void (hasCeased = true),
    // The stand-in keeps every call; who implements it recognizes the repeated ones.
    recorded: () =>
      Number(hasCeased && resourceChanges.received.some(({ unit }) => unit === owner.unit)),
  };
});

const second = 1000;

test("Execution fails twice and answers in the third call, and Engineering is not called again", async (t) => {
  const { clock, neighbors, logged, records, module } = await requested(t);
  const { execution, engineering } = neighbors.resourceChanges;
  execution.failures = 2;
  await clock.advance(0);
  expect(await module.sandboxes.request(r1)).toMatchObject({ kind: "ready" });
  expect([execution.failures, engineering.received]).toEqual([1, [owner]]);
  await clock.advance(second);
  expect([execution.failures, execution.received]).toEqual([0, []]);
  await clock.advance(10 * second - 1);
  expect(execution.received).toEqual([]);
  await clock.advance(1);
  await clock.advance(24 * 60 * 60 * second);
  expect([execution.received, engineering.received]).toEqual([[owner], [owner]]);
  expect(logged.map(({ code, operation }) => [code, operation])).toEqual([
    ["operation-failed", "tell-execution"],
    ["operation-failed", "tell-execution"],
  ]);
  expect(records.read.all("SELECT * FROM failures")).toEqual([]);
  logged.length = 0;
});

test("a sandbox disappears and the Controller falls before the notice: both are told after the restart", async (t) => {
  const { clock, neighbors, logged, world, resource, module, open } = await offered(t);
  const { execution, engineering } = neighbors.resourceChanges;
  await clock.advance(0);
  expect([execution.received, engineering.received]).toEqual([[owner], [owner]]);
  execution.failures = 1;
  engineering.failures = 1;
  world.instances.get("i-1")!.state = "deleted";
  expect(await module.sandboxSituation.verify({ resource })).toEqual({ kind: "ceased" });
  await clock.advance(0);
  expect([execution.failures, engineering.failures]).toEqual([0, 0]);
  logged.length = 0;
  await open();
  await clock.advance(second);
  expect([execution.received, engineering.received]).toEqual([
    [owner, owner],
    [owner, owner],
  ]);
});

/** What the loop still keeps of what failed. */
const failedIn = ({ records }: Pick<Awaited<ReturnType<typeof offered>>, "records">) =>
  records.read.all("SELECT object, operation FROM failures ORDER BY object");

test("a failure of a sandbox that has nothing left to do is forgotten", async (t) => {
  const place = await requested(t);
  const { clock, neighbors, logged, module } = place;
  const { sandboxProviders } = neighbors;
  const configured = sandboxProviders.values;
  sandboxProviders.values = { providers: [] };
  await clock.advance(0);
  sandboxProviders.values = configured;
  expect(failedIn(place)).toMatchObject([{ operation: "open" }]);
  // It ends before the repetition.
  await module.slots.end(s1);
  await clock.advance(0);
  expect(failedIn(place)).toMatchObject([{ operation: "open" }]);
  neighbors.resourceChanges.execution.failures = 1;
  await clock.advance(10 * second);
  expect(await module.slots.read(s1)).toEqual({ kind: "ended" });
  // Engineering knows the end, and Execution does not.
  expect(failedIn(place)).toMatchObject([{ operation: "open" }, { operation: "tell-execution" }]);
  await clock.advance(second);
  expect(failedIn(place)).toEqual([]);
  logged.length = 0;
});

test("a failure of a slot that ended is forgotten", async (t) => {
  const place = await offered(t);
  const { clock, logged, records, resource, module } = place;
  await module.sandboxes.releaseUse({ resource });
  await module.sandboxPreservation.release({ resource });
  await clock.advance(10 * second);
  const { document } = records.read.one("SELECT document FROM resources")!;
  const write = (text: string) =>
    records.transaction((db) => db.run("UPDATE resources SET document = ?", text));
  write("{");
  await expect(module.slots.end(s1)).rejects.toThrow("cannot be read");
  await clock.advance(60 * second);
  expect(failedIn(place)).toEqual([{ object: "slot/s1", operation: "plan" }]);
  write(String(document));
  expect(await module.slots.end(s1)).toEqual({ kind: "ended" });
  expect(failedIn(place)).toEqual([]);
  logged.length = 0;
});
