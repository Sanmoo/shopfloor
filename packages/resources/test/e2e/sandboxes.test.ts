import { expect, test, type TestContext, vi } from "vitest";
import {
  sandboxesContractTests,
  sandboxesStandIn,
  sandboxReason,
  type Trouble,
} from "../../api-test/sandboxes.ts";
import type { Sandboxes } from "../../src/api/sandboxes.ts";
import { isPending } from "../../src/domain/ending.ts";
import { isOpen, type Resource } from "../../src/domain/resource.ts";
import { markedKey } from "../doubles/provider-world.ts";
import { readyImage } from "../image.ts";
import { lizard } from "../neighbors.ts";
import { resourcesFor } from "./resources.ts";

type Answer = Awaited<ReturnType<Sandboxes["request"]>>;

const answerOf = (code: Trouble): Answer => {
  const reason = sandboxReason(code);
  if (code === "provider-failure") return { kind: "failed", reason };
  return { kind: code === "invalid-request" ? "rejected" : "wait", reason };
};

sandboxesContractTests("stand-in", async () => {
  const sandboxes = sandboxesStandIn();
  const { answers } = sandboxes;
  const creating: Answer = { kind: "wait", reason: sandboxReason("creating") };
  answers.set("r1", creating);
  answers.set("r2", { kind: "wait", reason: sandboxReason("previous-not-ceased") });
  answers.set("r3", { kind: "slot-unusable" });
  let settled: Answer | undefined;
  let passed: "not-operable" | "recovered" = "not-operable";
  let created = 0;
  let isPreserved = true;
  return {
    open: async () => sandboxes,
    async settle() {
      if (settled) answers.set("r1", settled);
      else {
        answers.delete("r1");
        created = 1;
      }
    },
    async pass(seconds) {
      if (seconds === 10) return;
      answers.set("r1", { kind: "failed", reason: sandboxReason(passed) });
      answers.set("r2", creating);
    },
    loseCreation: () => {
      settled = creating;
      created = 1;
      passed = "recovered";
    },
    removeSandboxes: () => void (settled = { kind: "failed", reason: sandboxReason("vanished") }),
    silenceProgram: () => void (settled = creating),
    trouble: (trouble) => void (settled = answerOf(trouble)),
    stop: () => void answers.set("r1", { kind: "wait", reason: sandboxReason("withheld") }),
    endSlot: async () => {
      settled = { kind: "slot-unusable" };
      answers.set("r1", settled);
    },
    changeImage: () => {
      settled = { kind: "image-changed" };
      answers.set("r1", settled);
    },
    created: () => created,
    releasePreservation: async () => void (isPreserved = false),
    isRunning: () => isPreserved || sandboxes.released.size === 0,
  };
});

const w1 = { type: "work", unit: "W1" } as const;
const s1 = { id: "s1", owner: w1 };
const r1 = { id: "r1", owner: w1, slot: "s1", image: { image: "m1", preparation: 1 } };

/** W1 has the slot `s1`, and the preparation 1 of the image `m1` is ready. */
async function withSlot(t: TestContext) {
  const resources = resourcesFor(t);
  resources.images.create("m1", {
    aggregate: readyImage(),
    answer: { kind: "ready" },
  });
  const module = await resources.open();
  await module.slots.request(s1);
  return { ...resources, module };
}

const troubles: Record<Trouble, (resources: ReturnType<typeof resourcesFor>) => void> = {
  "provider-silent": ({ world }) => void (world.isDown = true),
  "provider-limit": ({ world }) => void (world.creation = "limit"),
  "provider-failure": ({ world }) => void (world.creation = "failure"),
  "invalid-request": ({ world }) => void (world.creation = "invalid"),
  "key-missing": ({ keys }) => keys.clear(),
  "other-account": ({ world }) => void world.projects.set(markedKey, "prj_999"),
  "key-refused": ({ world }) => world.projects.clear(),
};

sandboxesContractTests("real", async (t) => {
  const resources = await withSlot(t);
  const { neighbors, clock, world, images, open } = resources;
  let { module } = resources;
  return {
    open: async () => (module = await open()).sandboxes,
    settle: () => clock.advance(0),
    pass: (seconds) => clock.advance(seconds * 1000),
    silenceProgram: () => void (world.bootSeconds = Number.POSITIVE_INFINITY),
    loseCreation: () => void (world.creation = "its answer is lost"),
    removeSandboxes: () => {
      for (const instance of world.instances.values()) instance.state = "deleted";
    },
    trouble: (trouble) => troubles[trouble](resources),
    stop: () => void (neighbors.operatingCondition.isStopping = true),
    endSlot: async () => {
      await module.slots.end(s1);
    },
    changeImage: () =>
      void images.update("m1", () => ({
        aggregate: readyImage(2),
        answer: { kind: "ready" },
      })),
    created: () => world.instances.size,
    async releasePreservation(resource) {
      await module.sandboxPreservation.release({ resource });
    },
    isRunning: () => [...world.instances.values()].some(({ state }) => state === "running"),
  };
});

test("a sandbox out of reach is tried again, with the reason in the log", async (t) => {
  const { clock, world, logged, module } = await withSlot(t);
  world.bootSeconds = 1;
  await module.sandboxes.request(r1);
  await clock.advance(0);
  const { resource, program } = world.instances.get("i-1")!;
  program.isOutOfReach = true;
  await clock.advance(5000);
  const silence = { code: "sandbox-silent", resource, detail: "the connection fell" };
  expect(logged).toEqual([silence, silence]);

  program.isOutOfReach = false;
  await clock.advance(1000);
  expect(await module.sandboxes.request(r1)).toEqual({ kind: "ready", resource });
});

test("a refusal by quota sends again after 60 seconds, and not before, until there is one", async (t) => {
  const { neighbors, clock, world, module } = await withSlot(t);
  world.creation = "limit";
  await module.sandboxes.request(r1);
  await clock.advance(59_999);

  world.creation = "works";
  // Neither to ask again nor the request of another owner hurries it.
  await module.sandboxes.request(r1);
  neighbors.sandboxProviders.values = { providers: [lizard("main", 2)] };
  const w2 = { type: "work", unit: "W2" } as const;
  await module.slots.request({ id: "s2", owner: w2 });
  const r2 = { ...r1, id: "r2", owner: w2, slot: "s2" };
  await module.sandboxes.request(r2);
  await clock.advance(0);
  expect(await module.sandboxes.request(r2)).toMatchObject({ kind: "ready" });
  const sentTo = (unit: string) =>
    world.received.filter(({ owner }) => owner.unit === unit).map(({ at }) => at);
  expect(sentTo("W1")).toEqual(["2026-12-28T10:00:00.000Z"]);

  await clock.advance(1);
  await clock.advance(600_000);
  expect(sentTo("W1")).toEqual(["2026-12-28T10:00:00.000Z", "2026-12-28T10:01:00.000Z"]);
  expect(sentTo("W2")).toEqual(["2026-12-28T10:00:59.999Z"]);
  expect(await module.sandboxes.request(r1)).toMatchObject({ kind: "ready" });
});

test("the columns are the ones of the document, and a damaged one still holds its owner", async (t) => {
  const { clock, world, records, logged, module, open } = await withSlot(t);
  const rows = () =>
    records.read.all("SELECT * FROM resources").map(({ document, ...columns }) => {
      const resource = JSON.parse(String(document)) as Resource;
      const { request } = resource;
      expect(columns).toEqual({
        id: resource.id,
        request: request.id,
        owner_type: request.owner.type,
        owner_unit: request.owner.unit,
        slot: request.slot,
        image: request.image.image,
        preparation: request.image.preparation,
        instance: resource.instance,
        used_at: resource.instance && resource.creation!.at,
        is_open: Number(isOpen(resource)),
        is_pending: Number(isPending(resource)),
      });
      return resource;
    });
  world.creation = "failure";
  await module.sandboxes.request(r1);
  expect(rows()).toMatchObject([{ openProtections: ["use", "preservation"], outcome: null }]);
  await clock.advance(0);
  world.creation = "works";
  await module.sandboxes.request({ ...r1, id: "r2" });
  await clock.advance(0);
  expect(rows()).toMatchObject([
    { outcome: "provider-failure", instance: null },
    { outcome: null, instance: "i-1", creation: { project: "prj_123", region: "us-east-1" } },
  ]);

  const another = `INSERT INTO resources
    SELECT 'another', document, request, owner_type, 'W2', slot, image, preparation, instance, used_at, 1, 1
      FROM resources WHERE request = 'r2'`;
  expect(() => records.transaction((db) => db.run(another))).toThrow("UNIQUE");

  const [, { id }] = rows() as [Resource, Resource];
  records.transaction((db) => db.run("UPDATE resources SET document = '{'"));
  const { sandboxes, slots } = await open();
  await expect(sandboxes.request({ ...r1, id: "r2" })).rejects.toThrow("cannot be read");
  expect(await sandboxes.request({ ...r1, id: "r3" })).toMatchObject({
    reason: { code: "previous-not-ceased" },
  });
  expect(world.instances.size).toBe(1);
  // The slot goes on taken: nobody knows what runs under it.
  await expect(slots.end(s1)).rejects.toThrow("cannot be read");
  await clock.advance(60_000);
  expect(await slots.read(s1)).toEqual({ kind: "ending" });
  // Only what is damaged stops.
  const stopped = logged.map(({ operation, object }) => `${String(operation)} ${String(object)}`);
  expect(new Set(stopped)).toEqual(new Set([`plan resource/${id}`, "plan slot/s1"]));
  logged.length = 0;
});

test("after the stop nothing is sent, and to close lets go of the provider", async (t) => {
  const { clock, world, logged, module } = await withSlot(t);
  world.creation = "limit";
  await module.sandboxes.request(r1);
  await clock.advance(0);
  const error = new Error("a connection did not close");
  const letGo = vi.spyOn(world.provider, "close").mockRejectedValueOnce(error);
  await module.stop();
  module.close();
  await clock.advance(60_000);
  expect(world.received).toHaveLength(1);
  expect(letGo).toHaveBeenCalledOnce();
  expect(logged).toEqual([{ code: "provider-close-failed", error }]);
});
