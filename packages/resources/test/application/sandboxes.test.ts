import { inspect } from "node:util";
import { controlledClock } from "@factory/shared/controlled-clock";
import { textOf } from "@factory/shared/clock";
import { describe, expect, onTestFinished, test, vi } from "vitest";
import { createResourceWork } from "../../src/application/resource-work.ts";
import { createSandboxes } from "../../src/application/sandboxes.ts";
import type { Allocation } from "../../src/domain/execution-capacity.ts";
import type { Image } from "../../src/domain/image.ts";
import { isOpen, type Resource } from "../../src/domain/resource.ts";
import { documentsInMemory, resourcesInMemory } from "../doubles/documents.ts";
import { executionCapacityInMemory } from "../doubles/execution-capacity.ts";
import { markedKey, providerWorld } from "../doubles/provider-world.ts";
import { endless } from "../doubles/writes.ts";
import { lizard, neighborsOf } from "../neighbors.ts";

const owner = { type: "work", unit: "W1" } as const;
const r1 = { id: "r1", owner, slot: "s1", image: { image: "m1", preparation: 1 } };
const waits = (code: string) => ({ kind: "wait", reason: { code } });

/** W1 has the slot `s1`, and the preparation 1 of the image `m1` is ready. */
function installation() {
  const slots = new Map<string, Allocation>([
    ["s1", { id: "s1", owner, provider: "main", state: "granted" }],
  ]);
  const images = new Map<string, Image>([
    ["m1", { provider: "main", preparation: { number: 1, snapshot: "snap-1" } }],
  ]);
  const kept = new Map<string, Resource>();
  const writes = endless();
  const neighbors = neighborsOf();
  const clock = controlledClock("2026-12-28T10:00:00.000Z");
  const world = providerWorld(clock);
  const keys = new Map([["lizard-key", markedKey]]);
  let ids = 0;
  onTestFinished(() => {
    expect(inspect([kept, world.received], { depth: Infinity })).not.toContain(markedKey);
  });
  /** Again over the same records, as another process. */
  function create() {
    const deps = {
      ...neighbors,
      capacity: executionCapacityInMemory(slots, writes),
      images: documentsInMemory(images, writes),
      resources: resourcesInMemory(kept, writes),
    };
    const sandboxes = createSandboxes({
      ...deps,
      newId: () => `S${(ids += 1)}`,
      wake: () => {},
    });
    const work = createResourceWork({
      ...deps,
      credentialFiles: { key: async (reference) => keys.get(reference) ?? null },
      providers: { lizard: world.provider },
      mark: () => "0123456789ab",
      now: () => textOf(clock.now()),
      reportSilence: () => {},
    });
    const due = () => work.objects().flatMap((object) => work.plan(object).due);
    return {
      sandboxes,
      due,
      /** Runs what is due, once. */
      round: async () => {
        const answers = [];
        for (const operation of due()) answers.push(await operation.run());
        return answers;
      },
    };
  }
  return { slots, images, kept, writes, neighbors, clock, world, keys, create };
}

type Place = ReturnType<typeof installation>;

/** `r1` was asked for, and nothing was sent yet. */
async function requested() {
  const place = installation();
  const process = place.create();
  expect(await process.sandboxes.request(r1)).toMatchObject(waits("creating"));
  return { ...place, ...process };
}

const endSlot = ({ slots }: Place) => {
  slots.set("s1", { ...slots.get("s1")!, state: "ended" });
};
const changeImage = ({ images }: Place) => {
  images.set("m1", { provider: "main", preparation: { number: 2, snapshot: "snap-2" } });
};
const stopInstallation = ({ neighbors }: Place) => {
  neighbors.operatingCondition.isStopping = true;
};

/** Calls `event` when the question arrives, before its answer. */
function during<Port extends object>(port: Port, name: keyof Port, event: () => unknown) {
  const original = Reflect.get(port, name) as (...input: unknown[]) => unknown;
  const spy = vi.spyOn(port as Record<string, (...input: unknown[]) => unknown>, String(name));
  spy.mockImplementationOnce(async (...input) => {
    await event();
    return await original.apply(port, input);
  });
}

describe("while the last question of a request is answered", () => {
  test.each([
    { event: "the slot ends", happens: endSlot, answer: { kind: "slot-unusable" } },
    { event: "the image changes", happens: changeImage, answer: { kind: "image-changed" } },
  ])("$event", async ({ happens, answer }) => {
    const place = installation();
    during(place.neighbors.operatingCondition, "check", () => happens(place));
    expect(await place.create().sandboxes.request(r1)).toEqual(answer);
    expect(place.kept.size).toBe(0);
  });
});

test("a new request waits for who holds the Configuration, and sees what changed", async () => {
  const { neighbors, kept, create } = installation();
  const changing = neighbors.configurationHold.change(() => {
    neighbors.sandboxProviders.values = { providers: [lizard("main", 0)] };
  });
  expect(await create().sandboxes.request(r1)).toEqual({ kind: "slot-unusable" });
  expect(kept.size).toBe(0);
  await changing;
});

test("a known request only looks at the records, and `ready` is recorded once", async () => {
  const { neighbors, kept, writes, sandboxes, round } = await requested();
  await round();
  await round();
  expect(kept.get("S1")).toMatchObject({ isReady: true, isOffered: false });
  const gate = Promise.withResolvers<void>();
  const holding = neighbors.configurationHold.whileUnchanged(() => gate.promise);

  expect(await sandboxes.request(r1)).toEqual({ kind: "ready", resource: "S1" });
  expect(kept.get("S1")!.isOffered).toBe(true);
  const { done } = writes;
  expect(await sandboxes.request(r1)).toEqual({ kind: "ready", resource: "S1" });
  expect(writes.done).toBe(done);
  gate.resolve();
  await holding;
});

test("without a Configuration no slot gives a sandbox", async () => {
  const { neighbors, kept, create } = installation();
  neighbors.sandboxProviders.values = null;
  expect(await create().sandboxes.request(r1)).toEqual({ kind: "slot-unusable" });
  expect(kept.size).toBe(0);
});

describe("while the account answers, before the creation", () => {
  test.each<{ event: string; happens: (place: Place) => unknown; answer: object }>([
    { event: "the team stops it", happens: stopInstallation, answer: waits("withheld") },
    {
      event: "the key file goes away",
      happens: ({ keys }) => keys.clear(),
      answer: waits("key-missing"),
    },
    {
      event: "the key file gets the key of another account",
      happens: ({ keys, world }) => {
        keys.set("lizard-key", "another-key");
        world.projects.set("another-key", "prj_999");
      },
      answer: waits("other-account"),
    },
    {
      event: "the key is refused",
      happens: ({ world }) => world.projects.clear(),
      answer: waits("key-refused"),
    },
    {
      event: "the key becomes of another account",
      happens: ({ world }) => world.projects.set(markedKey, "prj_999"),
      answer: waits("other-account"),
    },
  ])("$event: it waits, and nothing was sent", async ({ happens, answer }) => {
    const place = await requested();
    const { world, kept, sandboxes, round } = place;
    during(world.provider, "account", () => happens(place));

    expect(await round()).toEqual([{ waitSeconds: 60 }]);
    expect(world.received).toEqual([]);
    expect(kept.get("S1")).toMatchObject({ creation: null, outcome: null });
    expect(await sandboxes.request(r1)).toMatchObject(answer);
  });

  test.each([
    { event: "the slot ends", happens: endSlot, kind: "slot-unusable" },
    { event: "the image changes", happens: changeImage, kind: "image-changed" },
  ])("$event: it is never created", async ({ happens, kind }) => {
    const place = await requested();
    const { world, kept, sandboxes, round, due } = place;
    during(world.provider, "account", () => happens(place));

    await round();
    expect(world.received).toEqual([]);
    expect(kept.get("S1")).toMatchObject({ creation: null, outcome: kind });
    expect(due()).toEqual([]);
    expect(await sandboxes.request(r1)).toEqual({ kind });
  });
});

test.each([
  { event: "the slot ends", happens: endSlot, kind: "slot-unusable" },
  { event: "the image changes", happens: changeImage, kind: "image-changed" },
])("$event while the last question is answered: it is never created", async (change) => {
  const place = await requested();
  during(place.neighbors.operatingCondition, "check", () => change.happens(place));
  await place.round();
  expect(place.world.received).toEqual([]);
  expect(place.kept.get("S1")).toMatchObject({ creation: null, outcome: change.kind });
});

test("a stop right after the last question finds the creation already sent", async () => {
  const { neighbors, world, round } = await requested();
  let sent: Promise<number> | undefined;
  vi.spyOn(neighbors.operatingCondition, "check").mockImplementationOnce(() => {
    const answer = Promise.resolve({ kind: "allowed" } as const);
    // The second turn after the answer: one `await` before the creation would let it in.
    sent = answer.then(() => {}).then(() => world.received.length);
    return answer;
  });
  await round();
  expect(await sent).toBe(1);
});

test("what is due has the same mark at every look, and a reason that lasts is written once", async () => {
  const { keys, writes, due, round, sandboxes } = await requested();
  keys.clear();
  await round();
  const { done } = writes;
  await round();
  expect(writes.done).toBe(done);
  expect(due().map(({ name, mark }) => [name, mark])).toEqual([["create", "r1"]]);

  keys.set("lizard-key", markedKey);
  await round();
  expect(await sandboxes.request(r1)).toMatchObject(waits("creating"));
  expect(due().map(({ name, mark }) => [name, mark])).toEqual([["open", "i-1"]]);
});

test("what happens after the record of the creation does not take it back", async () => {
  const place = await requested();
  const { world, kept, due, round } = place;
  during(world.provider, "create", () => {
    stopInstallation(place);
    endSlot(place);
    changeImage(place);
    // From the record on, nobody sends another one.
    expect(kept.get("S1")!.creation).not.toBeNull();
    expect(due()).toEqual([]);
  });
  await round();
  expect(kept.get("S1")).toMatchObject({ instance: "i-1", outcome: null });
});

test("the same creation twice at the same time sends one", async () => {
  const { world, due } = await requested();
  await Promise.all([...due(), ...due()].map((operation) => operation.run()));
  expect(world.received).toHaveLength(1);
});

test.each(["does not arrive", "its answer is lost"] as const)(
  "a creation that %s is never sent again, and holds the owner",
  async (creation) => {
    const { world, clock, round, create } = await requested();
    world.creation = creation;
    expect(await round()).toEqual([undefined]);
    world.creation = "works";

    const restarted = create();
    await clock.advance(24 * 60 * 60_000);
    expect(await restarted.round()).toEqual([]);
    expect(await restarted.sandboxes.request(r1)).toMatchObject(waits("creating"));
    expect(await restarted.sandboxes.request({ ...r1, id: "r2" })).toMatchObject(
      waits("previous-not-ceased"),
    );
    expect(world.received).toHaveLength(1);
  },
);

test.each([null, { providers: [lizard("other", 1)] }])(
  "a sandbox in a provider that is not configured is a defect",
  async (values) => {
    const { neighbors, world, round } = await requested();
    neighbors.sandboxProviders.values = values;
    await expect(round()).rejects.toThrow("the provider main has a sandbox, and is not configured");
    expect(world.received).toEqual([]);
  },
);

test("to open waits without the key, and goes on when it is back", async () => {
  const { world, keys, sandboxes, round } = await requested();
  await round();
  keys.clear();
  expect(await round()).toEqual([{ waitSeconds: 60 }]);
  expect(await sandboxes.request(r1)).toMatchObject(waits("key-missing"));

  keys.set("lizard-key", markedKey);
  world.instances.get("i-1")!.program.isOutOfReach = true;
  await round();
  expect(await sandboxes.request(r1)).toMatchObject(waits("creating"));
});

describe("a fall, from the request until `ready`", () => {
  /** What a caller and the loop do, until there is nothing left to do or the process falls. */
  async function whole({ sandboxes, round }: ReturnType<Place["create"]>) {
    await sandboxes.request(r1);
    for (let rounds = 0; rounds < 5; rounds += 1) await round();
    return await sandboxes.request(r1);
  }

  test.each([0, 1, 2, 3, 4, 5])("after %i of the 5 writes", async (last) => {
    const { writes, world, kept, create } = installation();
    writes.last = last;
    await whole(create()).catch(() => {});
    expect(writes.done).toBe(last);

    Object.assign(writes, endless());
    const answer = await whole(create());
    // After the second write the request left, and only a reading may say what became of it.
    expect(answer.kind).toBe(last === 2 ? "wait" : "ready");
    expect(world.received).toHaveLength(1);
    // Every machine that somebody pays for has its record, which is open.
    for (const { resource } of world.instances.values()) {
      expect(isOpen(kept.get(resource)!)).toBe(true);
    }
    expect(kept.size).toBe(1);
  });
});
