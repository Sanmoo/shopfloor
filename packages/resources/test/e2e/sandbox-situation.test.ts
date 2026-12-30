import { existsSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, test, type TestContext, vi } from "vitest";
import {
  sandboxSituationContractTests,
  sandboxSituationStandIn,
} from "../../api-test/sandbox-situation.ts";
import { markedKey } from "../doubles/provider-world.ts";
import { builtProgram, sandbox } from "../sandbox.ts";
import { resourcesFor } from "./resources.ts";

sandboxSituationContractTests("stand-in", async () => {
  const sandboxSituation = sandboxSituationStandIn();
  const { situations } = sandboxSituation;
  const resource = "S1";
  situations.set(resource, { kind: "alive" });
  const cease = () => void situations.set(resource, { kind: "ceased" });
  return {
    open: async () => sandboxSituation,
    resource,
    pass: async () => {},
    remove: cease,
    end: async () => cease(),
    trouble: () => void situations.set(resource, { kind: "verifying" }),
    mend: cease,
  };
});

const second = 1000;
const minute = 60 * second;
const owner = { type: "work", unit: "W1" } as const;
const s1 = { id: "s1", owner };
const r1 = { id: "r1", owner, slot: "s1", image: { image: "m1", preparation: 1 } };

/** `r1` was asked for at 10:00:00, and the loop did nothing yet. */
async function requested(t: TestContext) {
  const place = resourcesFor(t);
  place.images.create("m1", {
    aggregate: { provider: "main", preparation: { number: 1, snapshot: "snap-1" } },
    answer: { kind: "ready" },
  });
  const module = await place.open();
  await module.slots.request(s1);
  await module.sandboxes.request(r1);
  return { ...place, module };
}

async function offered(t: TestContext) {
  const place = await requested(t);
  await place.clock.advance(0);
  const answer = await place.module.sandboxes.request(r1);
  if (answer.kind !== "ready") throw new Error(`the sandbox is ${answer.kind}`);
  return { ...place, resource: answer.resource };
}

sandboxSituationContractTests("real", async (t) => {
  const { world, clock, resource, open, ...place } = await offered(t);
  let { module } = place;
  return {
    async open() {
      module = await open();
      await clock.advance(0);
      return module.sandboxSituation;
    },
    resource,
    pass: (seconds) => clock.advance(seconds * second),
    remove: () => void (world.instances.get("i-1")!.state = "deleted"),
    end: async () => {
      await module.slots.end(s1);
    },
    trouble: (trouble) => {
      if (trouble === "it fails") world.isDown = true;
      else if (trouble === "it never answers") {
        vi.spyOn(world.provider, "read").mockReturnValueOnce(new Promise(() => {}));
      } else world.projects.set(markedKey, "prj_999");
    },
    mend: () => void (world.isDown = false),
  };
});

const timesOf = (instants: readonly string[]) => instants.map((instant) => instant.slice(11, 19));

test("a creation without an answer: found in 10 seconds, ended, and `recovered` in 20", async (t) => {
  const { module, clock, world, logged } = await requested(t);
  world.creation = "its answer is lost";
  await clock.advance(20 * second - 1);
  expect(await module.sandboxes.request(r1)).toMatchObject({ kind: "wait" });
  await clock.advance(1);
  const recovered = { kind: "failed", reason: { code: "recovered" } };
  expect(await module.sandboxes.request(r1)).toMatchObject(recovered);
  expect(timesOf(world.searches)).toEqual(["10:00:10"]);
  expect(timesOf(world.ends)).toEqual(["10:00:10"]);
  expect(timesOf(world.readings)).toEqual(["10:00:20"]);
  expect(logged).toEqual([]);

  // Its slot was not lost, and the next search does not ask about an instance that has its record.
  const find = vi.spyOn(world.provider, "find");
  const r3 = { ...r1, id: "r3" };
  await module.sandboxes.request(r3);
  await clock.advance(20 * second);
  expect(await module.sandboxes.request(r3)).toMatchObject(recovered);
  expect(find.mock.calls.map(([, , known]) => known)).toEqual([["i-1"]]);
});

test("a creation that never arrived: not created at 10:05:00, and never before", async (t) => {
  const { module, clock, world, open } = await requested(t);
  world.creation = "does not arrive";
  await clock.advance(3 * minute);
  const { sandboxes, slots } = await open();
  await clock.advance(2 * minute - 1);
  expect(await sandboxes.request(r1)).toMatchObject({ kind: "wait" });
  await clock.advance(1);
  const failed = { kind: "failed", reason: { code: "provider-failure" } };
  expect(await sandboxes.request(r1)).toMatchObject(failed);
  expect(timesOf(world.searches)).toEqual(["10:00:10", "10:00:30", "10:01:00", "10:05:00"]);
  expect(world.received).toHaveLength(1);
  expect(await slots.end(s1)).toEqual({ kind: "ended" });
  await expect(module.slots.read(s1)).rejects.toThrow("database is not open");
});

test("the provider is silent since the creation, with a restart: 30 looks until 22:40, and they go on", async (t) => {
  const { clock, world, open } = await requested(t);
  world.creation = "its answer is lost";
  await clock.advance(0);
  world.isDown = true;
  world.accounts.length = 0;
  await clock.advance(5 * 60 * minute);
  const { sandboxes } = await open();
  await clock.advance(7 * 60 * minute + 40 * minute);
  expect(world.accounts).toHaveLength(30);
  expect(timesOf(world.accounts).at(-1)).toBe("22:40:00");

  world.isDown = false;
  await clock.advance(31 * minute);
  expect(timesOf(world.searches)).toEqual(["23:10:00"]);
  expect(await sandboxes.request(r1)).toMatchObject({ reason: { code: "recovered" } });
});

test("without the key nothing is asked, and it goes on in 60 seconds after it is back", async (t) => {
  const { module, clock, world, keys } = await requested(t);
  world.creation = "its answer is lost";
  await clock.advance(0);
  keys.clear();
  world.accounts.length = 0;
  await clock.advance(20 * minute);
  expect(await module.sandboxes.request(r1)).toMatchObject({ reason: { code: "key-missing" } });
  keys.set("lizard-key", markedKey);
  await clock.advance(minute);
  expect(world.searches).toHaveLength(1);
  await clock.advance(20 * minute);
  expect(await module.sandboxes.request(r1)).toMatchObject({ reason: { code: "recovered" } });

  world.creation = "works";
  const r2 = { ...r1, id: "r2" };
  await module.sandboxes.request(r2);
  await clock.advance(0);
  const ready = await module.sandboxes.request(r2);
  if (ready.kind !== "ready") throw new Error(`the sandbox is ${ready.kind}`);
  keys.clear();
  world.accounts.length = 0;
  const { sandboxSituation } = module;
  expect(await sandboxSituation.verify(ready)).toEqual({ kind: "verifying" });
  await clock.advance(20 * minute);
  expect(world.accounts).toEqual([]);
  keys.set("lizard-key", markedKey);
  await clock.advance(minute);
  expect(world.accounts).toHaveLength(1);
  expect(await sandboxSituation.read(ready)).toEqual({ kind: "alive" });
});

test("a sandbox in use disappears: `ceased`, both protections stay, and the slot does not come back", async (t) => {
  const { module, clock, world, records, resource } = await offered(t);
  // What the first operation records.
  records.transaction((db) =>
    db.run("UPDATE resources SET document = json_set(document, '$.isUsed', json('true'))"),
  );
  world.instances.get("i-1")!.state = "stopped";
  expect(await module.sandboxSituation.verify({ resource })).toEqual({ kind: "ceased" });
  expect(await module.slots.end(s1)).toEqual({ kind: "ending" });
  await clock.advance(24 * 60 * minute);
  expect(await module.slots.read(s1)).toEqual({ kind: "ending" });
  const { document } = records.read.one("SELECT document FROM resources")!;
  expect(JSON.parse(String(document))).toMatchObject({
    openProtections: ["use", "preservation"],
    cessation: "ended",
  });
  // Nothing is erased while somebody may still say what was lost.
  expect(world.ends).toEqual([]);
});

test("the reading fails: the loop reads again 10 seconds after, and not at its next turn", async (t) => {
  const { module, clock, world, resource } = await offered(t);
  await clock.advance(5 * minute);
  world.isDown = true;
  const { sandboxSituation } = module;
  expect(await sandboxSituation.verify({ resource })).toEqual({ kind: "verifying" });
  world.isDown = false;
  await clock.advance(10 * second);
  expect(timesOf(world.readings)).toEqual(["10:05:10"]);
  expect(await sandboxSituation.read({ resource })).toEqual({ kind: "alive" });
});

describe("with the program that goes in every image", () => {
  beforeAll(async () => {
    await builtProgram();
  }, 120_000);

  test("the provider starts the machine again: it answers after `verify`, and the command that ran is lost", async (t) => {
    const { root, link, restart } = await sandbox();
    const { module, clock, world } = await requested(t);
    vi.spyOn(world.provider, "link").mockImplementation(() => link());
    const ready = await vi.waitFor(async () => {
      await clock.advance(0);
      const answer = await module.sandboxes.request(r1);
      if (answer.kind !== "ready") throw new Error(`the sandbox is ${answer.kind}`);
      return answer;
    }, 5000);
    const command = {
      id: "c50",
      invocation: null,
      argv: ["sh", "-c", "touch began; sleep 600"],
      cwd: "/workspace",
      seconds: 900,
      maxOutputBytes: 100,
    };
    const ran = link().run(command);
    await vi.waitFor(() => expect(existsSync(join(root, "workspace/began"))).toBe(true), 5000);

    await restart();
    expect(await ran).toMatchObject({ kind: "unreachable" });
    expect(await module.sandboxSituation.verify(ready)).toEqual({ kind: "alive" });
    expect(await link().hello()).toMatchObject({ kind: "ready" });
    expect(await link().run(command)).toEqual({ kind: "lost" });
  });
});
