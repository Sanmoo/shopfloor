import { getEventListeners } from "node:events";
import { describe, expect, test } from "vitest";
import type { Image } from "../../src/domain/image.ts";
import { markedKey } from "../doubles/provider-world.ts";
import { endless } from "../doubles/writes.ts";
import { lizard } from "../neighbors.ts";
import {
  during,
  endSlot,
  installation,
  owner,
  type Place,
  r1,
  s1,
  stopInstallation,
  waits,
} from "./installation.ts";

type Process = ReturnType<Place["create"]>;
const minute = 60_000;
const w2 = { type: "work", unit: "W2" } as const;
const s2 = { id: "s2", owner: w2 };
const files = [{ path: "Dockerfile", content: Buffer.from("FROM ubuntu"), executable: false }];
const i1 = { owner, slot: "s1", files, supersedes: null };
const i2 = { ...i1, owner: w2, slot: "s2" };

const names = ({ due }: Pick<Process, "due">) => due().map(({ name }) => name);
const imageOf = ({ prepared }: Pick<Place, "prepared">): Image =>
  [...prepared].find(([id]) => id !== "m1")![1];
const auxiliaries = ({ world }: Pick<Place, "world">) =>
  [...world.instances.values()].map(({ isUploaded, state }) => [
    isUploaded ? "construct" : "verify",
    state,
  ]);

/** Every auxiliary is over, and nothing begins by itself. */
const isQuiet = ({ kept, due, notices }: Place & Process) =>
  [...kept.values()].every(({ outcome }) => outcome !== null) &&
  due().length === 0 &&
  notices().length === 0;

/** Lets everything happen until `isDone`, and the clock goes on 10 seconds at a time. */
async function until(place: Place & Process, isDone: () => boolean) {
  for (let turns = 0; !isDone(); turns += 1) {
    if (turns > 300) throw new Error("it never ends");
    await place.round();
    await place.clock.advance(10_000);
  }
}

/** W1 asked for the image, and the instance that constructs is open. */
async function constructing(change: (place: Place) => void = () => {}) {
  const place = installation();
  change(place);
  const both = { ...place, ...place.create() };
  expect(await both.images.obtain(i1)).toMatchObject(waits("constructing"));
  expect(names(both)).toEqual(["register"]);
  for (const next of ["create", "open", "advance"]) {
    await both.round();
    expect(names(both)).toEqual([next]);
  }
  return both;
}

/** The step inside the auxiliary, which goes on while the test does something else. */
function advance({ due }: Process) {
  const operation = due().find(({ name }) => name === "advance")!;
  return operation.run();
}

/** The image is ready, and nothing else runs. */
async function ready() {
  const place = await constructing();
  await until(place, () => isQuiet(place));
  expect(auxiliaries(place)).toEqual([
    ["construct", "deleted"],
    ["verify", "deleted"],
  ]);
  // The memory of the process does not grow with each image.
  expect(place.declarations.size).toBe(0);
  expect(getEventListeners(place.stopping.signal, "abort")).toEqual([]);
  return place;
}

const otherAccount = ({ world }: Place) => void world.projects.set(markedKey, "prj_999");

describe("the last question before the object is saved", () => {
  test.each([
    { what: "the team stops the Installation", happens: stopInstallation },
    { what: "the slot begins to end", happens: endSlot },
  ])(
    "while the account answers, $what: nothing is saved, and the auxiliary ends",
    async ({ happens }) => {
      const place = await constructing();
      const { world, clock } = place;
      // The first question is before the script.
      during(world.provider, "account", () =>
        during(world.provider, "account", () => happens(place)),
      );
      await place.round();
      expect(world.instances.get("i-1")!.program.scripts).toBe(1);
      expect(imageOf(place).preparation).toMatchObject({ object: null, objects: [] });
      await until(place, () => auxiliaries(place)[0]![1] === "deleted");
      await clock.advance(minute);
      await place.round();
      expect(world.saved).toEqual([]);
      expect(auxiliaries(place)).toEqual([["construct", "deleted"]]);
    },
  );

  test.each([
    {
      code: "key-missing",
      happens: ({ keys }: Place) => keys.clear(),
      repair: ({ keys }: Place) => void keys.set("lizard-key", markedKey),
    },
    {
      code: "key-refused",
      happens: ({ world }: Place) => world.projects.clear(),
      repair: ({ world }: Place) => void world.projects.set(markedKey, "prj_123"),
    },
    {
      code: "other-account",
      happens: otherAccount,
      repair: ({ world }: Place) => void world.projects.set(markedKey, "prj_123"),
    },
  ])(
    "with $code nothing is saved until it is repaired, and the script does not run again",
    async ({ code, happens, repair }) => {
      const place = await constructing();
      const { world, images } = place;
      const { program } = world.instances.get("i-1")!;
      world.work.scriptSeconds = 10;
      const step = advance(place);
      await place.clock.advance(0);
      happens(place);
      await place.clock.advance(10_000);
      expect(await step).toEqual({ waitSeconds: 60 });
      expect(world.saved).toEqual([]);
      expect(await images.obtain(i1)).toMatchObject(waits(code));

      repair(place);
      await place.round();
      expect(world.saved).toHaveLength(1);
      expect(program.scripts).toBe(1);
      expect(await images.obtain(i1)).toMatchObject(waits("constructing"));
    },
  );

  test("the loop stops while the account answers: nothing is saved, and the auxiliary goes on", async () => {
    const place = await constructing();
    const { world } = place;
    during(world.provider, "account", () =>
      during(world.provider, "account", () => place.stopping.abort()),
    );
    await place.round();
    await place.clock.advance(0);
    expect(world.saved).toEqual([]);
    expect(place.stops).toEqual([]);
    expect(auxiliaries(place)).toEqual([["construct", "running"]]);
  });

  test("what happens after its record does not take it back", async () => {
    const place = await constructing();
    during(place.world.provider, "save", () => {
      expect(imageOf(place).preparation.object).toMatch(/^factory-0123456789ab-S\d+$/);
      stopInstallation(place);
      endSlot(place);
    });
    await place.round();
    expect(place.world.objects.size).toBe(1);
  });
});

describe("before the script, with the auxiliary open", () => {
  test("the team stops the Installation: nothing runs, and the auxiliary ends", async () => {
    const place = await constructing();
    stopInstallation(place);
    await place.round();
    expect(names(place)).toEqual(["end"]);
    expect(place.world.instances.get("i-1")!.program.scripts).toBe(0);
  });

  test("the key is not there: it waits for the key, and runs", async () => {
    const place = await constructing();
    place.world.work.scriptSeconds = 60;
    place.keys.clear();
    expect(await place.round()).toEqual([{ waitSeconds: 60 }]);
    expect(await place.images.obtain(i1)).toMatchObject(waits("key-missing"));
    place.keys.set("lizard-key", markedKey);
    const running = advance(place);
    await place.clock.advance(0);
    expect(await place.images.obtain(i1)).toMatchObject(waits("constructing"));
    await place.clock.advance(minute);
    await running;
    expect(place.world.saved).toHaveLength(1);
  });
});

describe("while something runs inside", () => {
  const endsSlot = ({ slots }: Pick<Process, "slots">) => slots.end(s1);
  test.each([
    { step: "script", happens: endsSlot },
    { step: "script", happens: stopInstallation },
    { step: "report", happens: endsSlot },
    { step: "report", happens: stopInstallation },
  ])(
    "$happens.name, with the $step under way: it is noticed in 50 seconds, and the auxiliary ends",
    async ({ step, happens }) => {
      const place = await constructing();
      const { world, clock, kept } = place;
      Object.assign(world.work, { scriptSeconds: 1200, verificationSeconds: 600 });
      const isScript = step === "script";
      if (!isScript) {
        world.work.scriptSeconds = 0;
        await until(place, () => names(place).join() === "advance" && world.instances.size === 2);
      }
      let end: string | undefined;
      const running = advance(place).then(() => {
        end = clock.now().toString();
      });
      await clock.advance(100_000);
      const began = clock.now();
      await happens(place);
      await clock.advance(50_000);
      expect(end).toBeDefined();
      expect(began.until(end!).total("seconds")).toBeLessThanOrEqual(50);
      await running;
      const last = [...kept.values()].at(-1)!;
      expect(last).toMatchObject({ openProtections: [], outcome: null });
      expect(last.ending).not.toBeNull();
      await until(place, () => auxiliaries(place).every(([, state]) => state === "deleted"));
      expect(imageOf(place).preparation.state).toBe("under-way");
      expect(world.saved).toHaveLength(isScript ? 0 : 1);
      expect(place.stops).toEqual([
        isScript ? "the script: unreachable" : "the verification: no report",
      ]);
    },
  );

  test("only the loop stops: it does not wait, and another process goes on in the same auxiliary", async () => {
    const place = await constructing();
    const { world, clock } = place;
    world.work.scriptSeconds = 1200;
    const running = advance(place);
    await clock.advance(100_000);
    place.stopping.abort();
    expect(await running).toBeUndefined();
    await clock.advance(minute);
    expect(place.stops).toEqual([]);
    // What the first process was doing there comes to nothing.
    await clock.advance(1200_000);
    expect(world.saved).toEqual([]);
    expect(imageOf(place).preparation.object).toBeNull();

    const another = { ...place, ...place.create() };
    // Nobody asks again: the files are already inside.
    await advance(another);
    const { program, state } = world.instances.get("i-1")!;
    expect([program.scripts, state, world.saved.length]).toEqual([1, "running", 1]);
    await until(another, () => imageOf(place).preparation.state === "ready");
    expect(world.instances.size).toBe(2);
  });

  test("the machine disappears: its slot does not wait for it, and it is constructed in another", async () => {
    const place = await constructing();
    const { world, clock } = place;
    world.work.scriptSeconds = 1200;
    const running = advance(place);
    await clock.advance(1000);
    world.instances.get("i-1")!.state = "deleted";
    await clock.advance(50_000);
    await running;
    await until(place, () => isQuiet(place));
    world.work.scriptSeconds = 0;
    expect(await place.images.obtain(i1)).toMatchObject(waits("constructing"));
    await until(place, () => imageOf(place).preparation.state === "ready");
    expect(imageOf(place).preparation.number).toBe(1);
  });
});

describe("what goes wrong inside only ends the auxiliary, and the next request begins the step again", () => {
  test.each<{
    what: string;
    breaks: (place: Place) => void;
    step: "construct" | "verify";
    why: string;
  }>([
    {
      what: "the script fails",
      breaks: ({ world }) => void (world.work.exitCode = 3),
      step: "construct",
      why: "the script ended with 3",
    },
    {
      what: "the provider refuses to save, and not by quota",
      breaks: ({ world }) => void (world.saving = "failure"),
      step: "construct",
      why: "the provider refused to save it",
    },
    {
      what: "the object never appears",
      breaks: ({ world }) => void (world.saving = "does not arrive"),
      step: "construct",
      why: "the object did not appear in time",
    },
    {
      what: "an item of the contract is not met",
      breaks: ({ world }) => void (world.work.states["git"] = "missing"),
      step: "verify",
      why: "the contract is unmet",
    },
    {
      what: "an item of the contract is not in the report",
      breaks: ({ world }) => {
        delete world.work.states["git"];
      },
      step: "verify",
      why: "the contract is unmet",
    },
  ])("$what", async ({ breaks, step, why }) => {
    const place = await constructing(breaks);
    const { world, stops } = place;
    await until(place, () => isQuiet(place));
    expect(stops).toEqual([why]);
    const { preparation } = imageOf(place);
    expect(preparation).toMatchObject({ number: 1, state: "under-way", step });
    const before = auxiliaries(place);
    expect(before.at(-1)).toEqual([step, "deleted"]);

    world.saving = "works";
    Object.assign(world.work, { exitCode: 0, states: { ...world.work.states, git: "met" } });
    // Nothing begins by itself.
    await place.clock.advance(60 * minute);
    await place.round();
    expect(auxiliaries(place)).toEqual(before);
    const code = step === "construct" ? "constructing" : "verifying";
    expect(await place.images.obtain(i1)).toMatchObject(waits(code));
    await until(place, () => imageOf(place).preparation.state === "ready");
    expect(auxiliaries(place)[before.length]![0]).toBe(step);
    expect(new Set(world.saved.map(({ object }) => object)).size).toBe(world.saved.length);
  });

  test("the files do not arrive", async () => {
    const place = await constructing();
    place.world.instances.get("i-1")!.program.isOutOfReach = true;
    await place.round();
    expect(place.stops).toEqual(["the files did not arrive: the connection fell"]);
    expect(names(place)).toEqual(["end"]);
  });
});

test("the provider refuses to save by quota: again every 60 seconds, by another name, and the script runs once", async () => {
  const place = await constructing(({ world }) => void (world.saving = "limit"));
  const { world, clock, images } = place;
  expect(await place.round()).toEqual([{ waitSeconds: 60 }]);
  expect(await images.obtain(i1)).toMatchObject(waits("provider-limit"));
  await clock.advance(minute);
  await place.round();
  world.saving = "works";
  await place.round();
  const names_ = world.saved.map(({ object }) => object);
  expect(new Set(names_).size).toBe(3);
  expect(imageOf(place).preparation).toMatchObject({ objects: [names_[2]], object: names_[2] });
  expect(world.instances.get("i-1")!.program.scripts).toBe(1);
  expect(await images.obtain(i1)).toMatchObject(waits("constructing"));
});

test("the answer of the save is lost: the object is looked for by its name, and it is saved once", async () => {
  const place = await constructing(({ world }) => {
    world.saving = "its answer is lost";
    world.usableAfterSeconds = 25;
  });
  const { world, clock, images } = place;
  await place.round();
  world.isDown = true;
  expect(await place.round()).toEqual([{ waitSeconds: 60 }]);
  expect(await images.obtain(i1)).toMatchObject(waits("provider-silent"));
  world.isDown = false;
  for (const passed of [0, 10_000, 10_000]) {
    await clock.advance(passed);
    expect(await place.round()).toEqual([{ waitSeconds: 10 }]);
    expect(await images.obtain(i1)).toMatchObject(waits("constructing"));
  }
  await clock.advance(10_000);
  await place.round();
  expect(imageOf(place).preparation).toMatchObject({
    step: "verify",
    waiting: null,
    snapshot: `snap-of-${world.saved[0]!.object}`,
  });
  expect(world.saved).toHaveLength(1);
});

test("the loop stops while the image is verified: its report comes to nothing there", async () => {
  const place = await constructing();
  place.world.work.verificationSeconds = 100;
  await until(place, () => place.world.instances.size === 2 && names(place).join() === "advance");
  const running = advance(place);
  await place.clock.advance(1000);
  place.stopping.abort();
  await running;
  await place.clock.advance(200_000);
  expect(imageOf(place).preparation.state).toBe("under-way");
});

test("who asks again wakes the loop only when the construction was missing something", async () => {
  const place = await constructing();
  const { images, woken } = place;
  await images.obtain(i1);
  await images.obtain(i1);
  expect(woken).toHaveLength(1);
  place.world.saving = "limit";
  await place.round();
  // Otherwise the 60 seconds of a refusal by quota would end sooner.
  expect(await images.obtain(i1)).toMatchObject(waits("provider-limit"));
  expect([woken.length, place.declarations.size]).toEqual([1, 0]);
});

test("the owner asks while the auxiliary that was given up still ends: nothing else begins", async () => {
  const place = await constructing(({ world }) => void (world.work.exitCode = 3));
  await place.round();
  expect(names(place)).toEqual(["end"]);
  expect(await place.images.obtain(i1)).toMatchObject(waits("previous-not-ceased"));
});

test("it stopped by itself and a restart finds it: its slot does not wait for anybody", async () => {
  const place = await constructing();
  place.world.instances.get("i-1")!.state = "stopped";
  const another = { ...place, ...place.create() };
  another.recover();
  await until(another, () => isQuiet(another));
  const [auxiliary] = [...place.kept.values()];
  expect(auxiliary).toMatchObject({ outcome: "vanished", openProtections: [], isCleaned: true });
});

describe("who carries the step", () => {
  /** There are two slots, and W2 has the other. */
  const twoSlots = ({ neighbors, allocations }: Place) => {
    neighbors.sandboxProviders.values = { providers: [lizard("main", 2)] };
    allocations.set("s2", { ...s2, provider: "main", state: "granted" });
  };

  test("another owner that asks meanwhile only waits", async () => {
    const place = await constructing(twoSlots);
    expect(await place.images.obtain(i2)).toMatchObject(waits("constructing"));
    await until(place, () => imageOf(place).preparation.state === "ready");
    expect(place.world.instances.size).toBe(2);
    expect(await place.images.obtain(i2)).toMatchObject({ kind: "ready" });
  });

  test("its slot ends: who asks next carries it, and only after the auxiliary of the first is over", async () => {
    const place = await constructing(twoSlots);
    const { world, images, slots } = place;
    world.end = "does not arrive";
    await slots.end(s1);
    expect(names(place)).toEqual(["end"]);
    expect(await images.obtain(i2)).toMatchObject(waits("constructing"));
    await place.round();
    await place.round();
    // It gives up too, and comes back with another slot.
    await slots.end(s2);
    place.allocations.set("s3", { id: "s3", owner: w2, provider: "main", state: "granted" });
    expect(await images.obtain({ ...i2, slot: "s3" })).toMatchObject(waits("constructing"));
    await place.round();
    await place.round();
    // The first one may still be constructing: two would be paid.
    expect(world.instances.size).toBe(1);
    Object.assign(world, { end: "works" });
    world.instances.get("i-1")!.state = "deleted";
    await until(place, () => imageOf(place).preparation.state === "ready");
    expect(imageOf(place).preparation.sponsor).toEqual({ owner: w2, slot: "s3" });
    expect(world.instances.size).toBe(3);
  });

  test("its slot ends with the creation of the auxiliary without an answer: it is found and ended first", async () => {
    const place = installation();
    twoSlots(place);
    const { world } = place;
    const both = { ...place, ...place.create() };
    await both.images.obtain(i1);
    world.creation = "its answer is lost";
    await both.round();
    await both.round();
    world.creation = "works";
    await both.slots.end(s1);
    expect(await both.images.obtain(i2)).toMatchObject(waits("constructing"));
    await until(both, () => imageOf(both).preparation.state === "ready");
    expect(auxiliaries(both).map(([step]) => step)).toEqual(["construct", "construct", "verify"]);
    expect(world.saved).toHaveLength(1);
  });

  test("what comes late to the first changes nothing for the second", async () => {
    const place = await constructing(twoSlots);
    place.world.saving = "limit";
    during(place.world.provider, "save", async () => {
      await place.slots.end(s1);
      await place.images.obtain(i2);
    });
    await place.round();
    expect(imageOf(place).preparation).toMatchObject({ sponsor: { slot: "s2" }, waiting: null });
  });

  test("its slot ends while its files arrive: they stay for the second, who does not ask again", async () => {
    const place = await constructing(twoSlots);
    const { link } = place.world.instances.get("i-1")!.program;
    during(link, "unpack", async () => {
      await place.slots.end(s1);
      await place.images.obtain(i2);
    });
    await until(place, () => imageOf(place).preparation.state === "ready");
    expect(auxiliaries(place).map(([step]) => step)).toEqual(["construct", "construct", "verify"]);
  });

  test("its slot ends in the verification, and the object is erased: the second constructs it again, after the auxiliary is over", async () => {
    const place = await constructing(twoSlots);
    const { world, images, slots } = place;
    await until(place, () => world.instances.size === 2);
    world.end = "does not arrive";
    await slots.end(s1);
    world.objects.clear();
    world.isDown = true;
    expect(await images.obtain(i2)).toMatchObject(waits("provider-silent"));
    world.isDown = false;
    expect(await images.obtain(i2)).toMatchObject(waits("constructing"));
    await place.round();
    await place.round();
    expect(world.instances.size).toBe(2);
    world.end = "works";
    await until(place, () => imageOf(place).preparation.state === "ready");
    expect(imageOf(place)).toMatchObject({
      preparation: { number: 2, sponsor: { slot: "s2" } },
      former: [{ number: 1, state: "absent" }],
    });
    const steps = auxiliaries(place).map(([step]) => step);
    expect(steps).toEqual(["construct", "verify", "construct", "verify"]);
  });

  test("its slot ends before the files arrive, and before the instance is registered", async () => {
    const place = installation();
    const both = { ...place, ...place.create() };
    await both.images.obtain(i1);
    during(place.neighbors.operatingCondition, "check", () => endSlot(place));
    await both.round();
    expect(both.due().map(({ name }) => name)).toEqual(["conclude"]);
    expect(place.kept.size).toBe(0);
  });
});

test("a restart before the files arrive: the auxiliary waits for who asks again, and serves", async () => {
  const place = await constructing();
  const another = { ...place, ...place.create() };
  expect(another.due()).toEqual([]);
  expect(await another.images.obtain(i1)).toMatchObject(waits("constructing"));
  expect(names(another)).toEqual(["advance"]);
  await until(another, () => imageOf(place).preparation.state === "ready");
  expect(place.world.instances.size).toBe(2);
});

test("another sandbox of the owner comes before the instance is registered: it waits for its end", async () => {
  const place = installation();
  const process = place.create();
  await process.images.obtain(i1);
  const [register] = process.due();
  await process.sandboxes.request(r1);
  await register!.run();
  expect([...place.kept.values()].map(({ auxiliary }) => auxiliary)).toEqual([null]);
  expect(names(process)).toEqual(["create"]);
});

test("before the instance is registered: a stop, and a provider without capacity", async () => {
  const place = installation();
  const process = place.create();
  await process.images.obtain(i1);
  stopInstallation(place);
  expect(await process.round()).toEqual([{ waitSeconds: 60 }]);
  expect(await process.images.obtain(i1)).toMatchObject(waits("withheld"));
  place.neighbors.operatingCondition.isStopping = false;
  for (const values of [{ providers: [lizard("main", 0)] }, null]) {
    place.neighbors.sandboxProviders.values = values;
    expect(await process.round()).toEqual([{ waitSeconds: 60 }]);
    expect(await process.images.obtain(i1)).toEqual({ kind: "slot-unusable" });
  }
  expect(place.kept.size).toBe(0);
  place.neighbors.sandboxProviders.values = { providers: [lizard("main", 1)] };
  await process.round();
  expect(await process.images.obtain(i1)).toMatchObject(waits("constructing"));
});

describe("an image that was ready", () => {
  test("another account is not a proof that the object is gone", async () => {
    const place = await ready();
    const { world, images } = place;
    during(world.provider, "readObject", () => otherAccount(place));
    expect(await images.obtain(i1)).toMatchObject(waits("provider-silent"));
    world.projects.set(markedKey, "prj_123");
    expect(await images.obtain(i1)).toMatchObject({ kind: "ready", image: { preparation: 1 } });
  });

  test("the object is not usable any more, and it is not known why", async () => {
    const place = await ready();
    place.world.usableAfterSeconds = Number.POSITIVE_INFINITY;
    expect(await place.images.obtain(i1)).toMatchObject(waits("provider-silent"));
  });

  test("erased, and two ask at the same time: one more preparation, and the first stays in the records", async () => {
    const place = await ready();
    const { world, images } = place;
    world.objects.clear();
    const answers = await Promise.all([images.obtain(i1), images.obtain(i1)]);
    expect(answers).toMatchObject([waits("constructing"), waits("constructing")]);
    expect(imageOf(place)).toMatchObject({
      preparation: { number: 2, object: null },
      former: [{ number: 1, state: "absent", object: world.saved[0]!.object }],
    });
    await until(place, () => imageOf(place).preparation.state === "ready");
    expect(await images.obtain(i1)).toMatchObject({ image: { preparation: 2 } });
    expect(world.instances.size).toBe(4);
  });

  test("the provider has another project: it is constructed there", async () => {
    const place = await ready();
    const { world, neighbors, images } = place;
    world.projects.set(markedKey, "prj_456");
    neighbors.sandboxProviders.values = {
      providers: [{ ...lizard("main", 1), project: "prj_456" }],
    };
    expect(await images.obtain(i1)).toMatchObject(waits("constructing"));
    expect(imageOf(place)).toMatchObject({
      preparation: { number: 2, account: { project: "prj_456" } },
      former: [{ number: 1, state: "ready" }],
    });
    await until(place, () => imageOf(place).preparation.state === "ready");
    expect(world.received.at(-1)).toMatchObject({ project: "prj_456" });
  });
});

test("each step that changes the answer is told to the owner, until it is heard", async () => {
  const place = await constructing();
  const { neighbors } = place;
  await until(place, () => place.notices().some(({ mark }) => mark === "1/verify"));
  const { execution } = neighbors.resourceChanges;
  const heard = execution.received.length;
  const notice = place
    .notices()
    .find(({ name, mark }) => mark === "1/verify" && name === "tell-execution")!;
  await notice.run();
  expect(execution.received.length).toBe(heard + 1);
  expect(
    place
      .notices()
      .filter(({ mark }) => mark === "1/verify")
      .map(({ name }) => name),
  ).toEqual(["tell-engineering"]);
  await until(place, () => imageOf(place).preparation.state === "ready");
  expect(place.notices().map(({ mark }) => mark)).toContain("1/ready");
});

describe("a fall after each write, from the request until the image is ready", () => {
  /** What Execution and the loop do: it asks until there is an image, and lets the slot go. */
  async function live(place: Place) {
    const process = place.create();
    process.recover();
    const both = { ...place, ...process };
    for (let turns = 0; (await process.images.obtain(i1)).kind === "wait"; turns += 1) {
      if (turns > 100) throw new Error("it never ends");
      await process.round();
      await place.clock.advance(10_000);
    }
    await process.slots.end(s1);
    await until(both, () => isQuiet(both) && place.allocations.get("s1")!.state === "ended");
  }

  test.each([
    { saving: "works", creation: "works", end: "works" },
    { saving: "its answer is lost", creation: "works", end: "only stops" },
  ] as const)("$saving, $creation, $end", async (world) => {
    function begin() {
      const place = installation();
      Object.assign(place.world, world);
      return place;
    }
    const isWhole = (place: Place) => {
      const states = [...place.world.instances.values()].map(({ state }) => state);
      expect(states).not.toContain("running");
      expect(place.allocations.get("s1")!.state).toBe("ended");
      expect(imageOf(place)).toMatchObject({
        preparation: { number: 1, state: "ready" },
        former: [],
      });
      const { saved } = place.world;
      expect(new Set(saved.map(({ object }) => object)).size).toBe(saved.length);
    };
    const whole = begin();
    await live(whole);
    isWhole(whole);
    expect(whole.world.instances.size).toBe(2);
    for (let last = 0; last < whole.writes.done; last += 1) {
      const place = begin();
      place.writes.last = last;
      await expect(live(place), `after ${last} writes`).rejects.toThrow("the process fell");
      Object.assign(place.writes, endless());
      await live(place);
      isWhole(place);
    }
  });
});
