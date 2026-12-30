import { describe, expect, test } from "vitest";
import type { ImagePreparation } from "../../src/api/types.ts";
import type { Work } from "../doubles/program.ts";
import { endless } from "../doubles/writes.ts";
import {
  advance,
  auxiliaries,
  type Both,
  constructing,
  i1,
  i2,
  imageOf,
  isQuiet,
  minute,
  names,
  twoSlots,
  until,
} from "./image-steps.ts";
import {
  during,
  endSlot,
  installation,
  owner,
  type Place,
  s1,
  stopInstallation,
  waits,
} from "./installation.ts";

const fails = (code: string) => ({ kind: "failed", reason: { code } });
const constructionFailed = (output: string, minutes: number | null) => ({
  kind: "refused",
  refusal: { type: "construction-failed", output, minutes },
});
const contractUnmet = (...items: [id: string, state: string][]) => ({
  kind: "refused",
  refusal: { type: "contract-unmet", items: items.map(([id, state]) => ({ id, state })) },
});
const last = ({ world }: Pick<Place, "world">) => [...world.instances.values()].at(-1)!;
const work =
  (change: Partial<Work>) =>
  ({ world }: Place) =>
    void Object.assign(world.work, change);
const inWorld =
  (change: Partial<Place["world"]>) =>
  ({ world }: Place) =>
    void Object.assign(world, change);

/** W1 asked for the image, and `step` is about to begin. */
async function before(step: "construct" | "verify") {
  const place = installation();
  const both = { ...place, ...place.create() };
  await both.images.obtain(i1);
  await until(both, () => imageOf(both).preparation.step === step);
  return both;
}

/** What each step finds wrong. `breaks`: before it begins. `meanwhile`: after a minute inside, where it takes three. */
const endings: {
  what: string;
  step: "construct" | "verify";
  breaks?: (place: Place) => void;
  meanwhile?: (place: Place) => void;
  answer: object;
}[] = [
  {
    what: "the script fails",
    step: "construct",
    breaks: work({ exitCode: 3, output: "Step 4/5\n", errors: "it failed" }),
    answer: constructionFailed("Step 4/5\nit failed", null),
  },
  {
    what: "the script does not end in its time",
    step: "construct",
    breaks: work({ scriptSeconds: 7200, errors: "still at step 4" }),
    answer: constructionFailed("still at step 4", 30),
  },
  {
    what: "the disk of the machine is full, and the files do not enter",
    step: "construct",
    breaks: work({ trouble: "no room for the files" }),
    answer: fails("step-lost"),
  },
  {
    what: "the disk of the machine is full, and the script does not start",
    step: "construct",
    breaks: work({ trouble: "no room for the script" }),
    answer: fails("step-lost"),
  },
  {
    what: "the answer of the script is out of form",
    step: "construct",
    breaks: work({ trouble: "forged" }),
    answer: fails("step-lost"),
  },
  {
    what: "somebody interrupted the script",
    step: "construct",
    breaks: work({ trouble: "interrupted" }),
    answer: fails("step-lost"),
  },
  {
    what: "the machine disappears",
    step: "construct",
    meanwhile: (place) => void (last(place).state = "deleted"),
    answer: fails("step-lost"),
  },
  {
    what: "the machine stops",
    step: "construct",
    meanwhile: (place) => void (last(place).state = "stopped"),
    answer: fails("step-lost"),
  },
  {
    what: "the machine runs, and the program never answers again",
    step: "construct",
    meanwhile: (place) => void (last(place).program.isOutOfReach = true),
    answer: fails("step-lost"),
  },
  {
    what: "the provider refuses to save, and not by quota",
    step: "construct",
    breaks: inWorld({ saving: "failure" }),
    answer: fails("provider-failure"),
  },
  {
    what: "the object never appears",
    step: "construct",
    breaks: inWorld({ saving: "does not arrive" }),
    answer: fails("step-lost"),
  },
  {
    what: "the object is never usable",
    step: "construct",
    breaks: inWorld({ usableAfterSeconds: Number.POSITIVE_INFINITY }),
    answer: fails("step-lost"),
  },
  ...(["construct", "verify"] as const).flatMap((step) => [
    {
      what: "the provider refuses to create the auxiliary",
      step,
      breaks: inWorld({ creation: "failure" }),
      answer: fails("provider-failure"),
    },
    {
      what: "the creation of the auxiliary never arrives",
      step,
      breaks: inWorld({ creation: "does not arrive" }),
      answer: fails("provider-failure"),
    },
    {
      what: "the auxiliary is found after a creation without an answer",
      step,
      breaks: inWorld({ creation: "its answer is lost" }),
      answer: fails("provider-failure"),
    },
    {
      what: "the auxiliary never answers",
      step,
      breaks: inWorld({ bootSeconds: Number.POSITIVE_INFINITY }),
      answer: fails("not-operable"),
    },
  ]),
  {
    what: "two items of the contract are not met",
    step: "verify",
    breaks: ({ world }) =>
      void Object.assign(world.work.states, { docker: "failed", git: "missing" }),
    answer: contractUnmet(
      ["tmp", "met"],
      ["docker", "failed"],
      ["workspace", "met"],
      ["shell", "met"],
      ["bash", "met"],
      ["git", "missing"],
    ),
  },
  {
    what: "an item of the contract is not in the report",
    step: "verify",
    breaks: ({ world }) => {
      delete world.work.states["git"];
    },
    answer: fails("step-lost"),
  },
  {
    what: "the report is out of form",
    step: "verify",
    breaks: work({ trouble: "forged" }),
    answer: fails("step-lost"),
  },
  {
    what: "there is no report in its time",
    step: "verify",
    breaks: work({ verificationSeconds: 7200 }),
    answer: fails("step-lost"),
  },
  {
    what: "the machine stops while it is verified",
    step: "verify",
    meanwhile: (place) => void (last(place).state = "stopped"),
    answer: fails("step-lost"),
  },
];

/** The step came to its end, with that wrong. */
async function ended({ step, breaks, meanwhile }: Omit<(typeof endings)[number], "answer">) {
  const place = await before(step);
  const { world } = place;
  const works = { ...world.work, states: { ...world.work.states } };
  breaks?.(place);
  if (meanwhile) {
    Object.assign(world.work, { scriptSeconds: 180, verificationSeconds: 180 });
    await until(place, () => names(place).join() === "advance");
    const running = advance(place);
    await place.clock.advance(minute);
    meanwhile(place);
    await place.clock.advance(5 * minute);
    await running;
  }
  await until(place, () => isQuiet(place));
  return {
    ...place,
    repair: () => {
      Object.assign(world.work, works);
      Object.assign(world, {
        saving: "works",
        creation: "works",
        usableAfterSeconds: 0,
        bootSeconds: 0,
      });
    },
  };
}

const isRefusal = ({ answer }: (typeof endings)[number]) => "refusal" in answer;

/** It is over, and nothing begins by itself, not even in a day. */
async function isOver(place: Both) {
  expect(auxiliaries(place).map(([, state]) => state)).not.toContain("running");
  await place.clock.advance(24 * 60 * minute);
  expect(isQuiet(place)).toBe(true);
}

test.each(endings.filter(isRefusal))("refused in $step: $what", async ({ answer, ...ending }) => {
  const place = await ended(ending);
  const { images, world } = place;
  const { length } = world.received;
  await isOver(place);
  expect(await images.obtain(i1)).toMatchObject(answer);
  place.repair();
  // What the files did once is not tried again.
  expect(await images.obtain(i1)).toMatchObject(answer);
  await until(place, () => isQuiet(place));
  expect(world.received).toHaveLength(length);
});

test.each(endings.filter((ending) => !isRefusal(ending)))(
  "failed in $step: $what",
  async ({ answer, ...ending }) => {
    const place = await ended(ending);
    const { images, world } = place;
    const { length } = world.received;
    await isOver(place);
    expect(await images.obtain(i1)).toMatchObject(answer);
    place.repair();
    // It is said once, and the same step begins again.
    const code = ending.step === "construct" ? "constructing" : "verifying";
    expect(await images.obtain(i1)).toMatchObject(waits(code));
    await until(place, () => imageOf(place).preparation.state !== "under-way");
    expect(await images.obtain(i1)).toMatchObject({ kind: "ready", image: { preparation: 1 } });
    expect(world.received[length]!.from === "construction").toBe(ending.step === "construct");
    expect(new Set(world.saved.map(({ object }) => object)).size).toBe(world.saved.length);
  },
);

test.each(["construct", "verify"] as const)(
  "the machine that is to %s stops before the program answers: the files are not to blame",
  async (step) => {
    const place = await before(step);
    await until(place, () => names(place).join() === "open");
    last(place).state = "stopped";
    await until(place, () => isQuiet(place));
    expect(await place.images.obtain(i1)).toMatchObject(fails("not-operable"));
  },
);

describe("the script ended with an error, and the machine is asked about before the files are blamed", () => {
  const failing = () => constructing(work({ exitCode: 137, errors: "killed" }));

  test("the machine is being taken away", async () => {
    const place = await failing();
    during(place.world.provider, "read", () => void (last(place).state = "deleted"));
    await until(place, () => isQuiet(place));
    expect(await place.images.obtain(i1)).toMatchObject(fails("step-lost"));
  });

  test("nobody knows: it waits, and the program says it again", async () => {
    const place = await failing();
    const { world } = place;
    during(world.provider, "read", () => void (world.isDown = true));
    expect(await place.round()).toEqual([{ waitSeconds: 60 }]);
    expect(await place.images.obtain(i1)).toMatchObject(waits("provider-silent"));
    world.isDown = false;
    await place.round();
    expect(await place.images.obtain(i1)).toMatchObject(constructionFailed("killed", null));
    expect(last(place).program.scripts).toBe(1);
  });

  test("the key is not there", async () => {
    const place = await failing();
    const { keys, world } = place;
    const { program } = last(place);
    const run = program.link.run.bind(program.link);
    program.link.run = async (...input) => {
      const ran = await run(...input);
      keys.clear();
      return ran;
    };
    expect(await place.round()).toEqual([{ waitSeconds: 60 }]);
    expect(await place.images.obtain(i1)).toMatchObject(waits("key-missing"));
    expect(world.readings).toEqual([]);
  });

  test.each([
    { what: "the slot begins to end", happens: endSlot },
    { what: "the team stops the Installation", happens: stopInstallation },
  ])("$what: nothing is recorded, and the auxiliary ends", async ({ happens }) => {
    const place = await failing();
    during(place.world.provider, "read", () => happens(place));
    await place.round();
    expect(imageOf(place).preparation).toMatchObject({ refusal: null, failure: null });
    await until(place, () => auxiliaries(place)[0]![1] === "deleted");
  });
});

test("the slot begins to end while a failure is found: nothing is recorded", async () => {
  const place = await constructing(inWorld({ saving: "failure" }));
  during(place.world.provider, "save", () => endSlot(place));
  await place.round();
  expect(imageOf(place).preparation).toMatchObject({
    failure: null,
    state: "under-way",
    objects: [],
  });
  expect(place.stops).toEqual(["nobody waits for it any more"]);
});

test("another slot takes the step while the key is proved: the first one does nothing inside", async () => {
  const place = await constructing(twoSlots);
  during(place.world.provider, "account", async () => {
    await place.slots.end(s1);
    await place.images.obtain(i2);
  });
  await place.round();
  expect(last(place).program.folders.size).toBe(0);
  expect(imageOf(place).preparation).toMatchObject({ sponsor: { slot: "s2" }, failure: null });
});

describe("the times are of the records, and a restart does not renew them", () => {
  const restarted = (place: Both): Both => ({ ...place, ...place.create() });
  /** From another process, which also reads whether everything still lives. */
  function restart(place: Both) {
    place.stopping.abort();
    const other = restarted(place);
    other.recover();
    return other;
  }

  test("30 minutes for the script", async () => {
    const place = await constructing(work({ scriptSeconds: 7200, errors: "step 4" }));
    const began = place.clock.elapsed();
    const running = advance(place);
    await place.clock.advance(20 * minute);
    const other = restart(place);
    await running;
    await until(other, () => imageOf(place).preparation.refusal !== null);
    expect(place.clock.elapsed() - began).toBeLessThanOrEqual(30 * minute + 60_000);
    expect(place.world.instances.size).toBe(1);
    expect(last(place).program.scripts).toBe(1);
    expect(await other.images.obtain(i1)).toMatchObject(constructionFailed("step 4", 30));
  });

  test("15 minutes for the report", async () => {
    const place = await before("verify");
    work({ verificationSeconds: 7200 })(place);
    await until(place, () => names(place).join() === "advance");
    const began = place.clock.elapsed();
    const running = advance(place);
    await place.clock.advance(10 * minute);
    const other = restart(place);
    await running;
    await until(other, () => imageOf(place).preparation.failure !== null);
    const passed = place.clock.elapsed() - began;
    expect(passed).toBeGreaterThanOrEqual(15 * minute);
    expect(passed).toBeLessThanOrEqual(16 * minute);
  });

  test("the report was ready in its time, and nobody could hear it until much later: it still counts", async () => {
    const place = await before("verify");
    work({ verificationSeconds: 60 })(place);
    await until(place, () => names(place).join() === "advance");
    const { world, clock } = place;
    const { program } = last(place);
    const running = advance(place);
    await clock.advance(minute / 2);
    program.isOutOfReach = true;
    world.isDown = true;
    await clock.advance(20 * minute);
    await running;
    program.isOutOfReach = false;
    world.isDown = false;
    await until(place, () => imageOf(place).preparation.state !== "under-way");
    expect(imageOf(place).preparation).toMatchObject({ state: "ready", failure: null });
    expect(program.reports).toBe(1);
  });

  test("5 minutes for the object to appear, and no more than that", async () => {
    const place = await constructing(inWorld({ saving: "does not arrive" }));
    const began = place.clock.elapsed();
    await until(place, () => imageOf(place).preparation.failure !== null);
    const passed = place.clock.elapsed() - began;
    expect(passed).toBeGreaterThanOrEqual(5 * minute);
    expect(passed).toBeLessThanOrEqual(6 * minute);
  });

  test("one that appeared, and is not usable yet, has the rest of the 30 minutes", async () => {
    const place = await constructing(inWorld({ usableAfterSeconds: 20 * 60 }));
    await until(place, () => imageOf(place).preparation.state === "ready");
    expect(place.stops).toEqual([]);
  });

  test("the script ends at the last minute: what it made still has the window to appear", async () => {
    const place = await constructing((it) => {
      work({ scriptSeconds: 29 * 60 + 50 })(it);
      it.world.usableAfterSeconds = 200;
    });
    await until(place, () => imageOf(place).preparation.state !== "under-way");
    expect(await place.images.obtain(i1)).toMatchObject({
      kind: "ready",
      image: { preparation: 1 },
    });
  });
});

describe("the provider is silent", () => {
  test.each([
    { step: "construct", happens: stopInstallation },
    { step: "verify", happens: stopInstallation },
    { step: "construct", happens: endSlot },
    { step: "verify", happens: endSlot },
  ] as const)(
    "and $happens.name with $step under way: that is noticed, and it is no failure",
    async ({ step, happens }) => {
      const place = await before(step);
      work({ scriptSeconds: 600, verificationSeconds: 600 })(place);
      await until(place, () => names(place).join() === "advance");
      const running = advance(place);
      await place.clock.advance(minute);
      place.world.isDown = true;
      happens(place);
      await place.clock.advance(50_000);
      expect(await running).toBeUndefined();
      expect([...place.kept.values()].at(-1)!.ending).not.toBeNull();
      expect(imageOf(place).preparation).toMatchObject({ failure: null, waiting: null });
    },
  );

  test("with the script under way: nothing changes, and the same script goes on", async () => {
    const place = await constructing(work({ scriptSeconds: 600 }));
    const { world, clock, images } = place;
    const running = advance(place);
    await clock.advance(minute);
    const { program } = last(place);
    program.isOutOfReach = true;
    world.isDown = true;
    await clock.advance(minute);
    expect(await running).toEqual({ waitSeconds: 60 });
    expect(await images.obtain(i1)).toMatchObject(waits("provider-silent"));
    program.isOutOfReach = false;
    world.isDown = false;
    await until(place, () => imageOf(place).preparation.state === "ready");
    expect(program.scripts).toBe(1);
    expect(place.stops).toEqual([]);
  });

  test("the provider started the machine again, without the program: it is started, and says that the script is lost", async () => {
    const place = await constructing(work({ scriptSeconds: 600 }));
    const running = advance(place);
    await place.clock.advance(minute);
    last(place).program.restartMachine();
    await place.clock.advance(minute);
    expect(await running).toEqual({ waitSeconds: 10 });
    await place.round();
    expect(await place.images.obtain(i1)).toMatchObject(fails("step-lost"));
  });

  test("only the program is, and comes back: also before the files arrive", async () => {
    const place = await constructing();
    const { program } = last(place);
    program.isOutOfReach = true;
    expect(await place.round()).toEqual([{ waitSeconds: 10 }]);
    expect(await place.images.obtain(i1)).toMatchObject(waits("constructing"));
    program.isOutOfReach = false;
    await until(place, () => imageOf(place).preparation.state === "ready");
    expect(place.world.instances.size).toBe(2);
  });

  test("the program never comes back, and the files did not arrive: it is not waited for forever", async () => {
    const place = await constructing();
    const began = place.clock.elapsed();
    last(place).program.isOutOfReach = true;
    await until(place, () => imageOf(place).preparation.failure !== null);
    expect(place.clock.elapsed() - began).toBeLessThanOrEqual(31 * minute);
    expect(await place.images.obtain(i1)).toMatchObject(fails("step-lost"));
  });

  test("the script ends with an error while nobody hears it: it is heard after its time", async () => {
    const place = await constructing(work({ scriptSeconds: 7200, errors: "step 4" }));
    const { program } = last(place);
    const running = advance(place);
    await place.clock.advance(29 * minute);
    program.isOutOfReach = true;
    await place.clock.advance(2 * minute);
    expect(await running).toEqual({ waitSeconds: 10 });
    expect(await place.round()).toEqual([{ waitSeconds: 10 }]);
    program.isOutOfReach = false;
    await until(place, () => imageOf(place).preparation.state !== "under-way");
    expect(await place.images.obtain(i1)).toMatchObject(constructionFailed("step 4", 30));
  });
});

test("no quota to save, until the time of the construction ends: the auxiliary ends, and the step begins again by itself", async () => {
  const place = await constructing(inWorld({ saving: "limit" }));
  const { world, clock } = place;
  const began = clock.elapsed();
  await until(place, () => imageOf(place).preparation.auxiliary === null);
  expect(clock.elapsed() - began).toBeGreaterThanOrEqual(30 * minute);
  expect(imageOf(place).preparation.waiting).toBe("provider-limit");
  // Nobody asks: the files are still in the memory.
  await until(place, () => world.instances.size === 2);
  expect(auxiliaries(place)).toEqual([
    ["construct", "deleted"],
    ["construct", "running"],
  ]);
  world.saving = "works";
  await until(place, () => imageOf(place).preparation.state === "ready");
  expect(imageOf(place)).toMatchObject({ preparation: { number: 1 }, former: [] });
  expect(imageOf(place).preparation.objects).toHaveLength(1);
});

describe("a refusal", () => {
  async function refused(change: (place: Place) => void = () => {}) {
    const place = await constructing((it) => {
      work({ exitCode: 3, errors: "step 4" })(it);
      change(it);
    });
    await until(place, () => imageOf(place).preparation.refusal !== null);
    const answer = await place.images.obtain(i1);
    if (answer.kind !== "refused") throw new Error(answer.kind);
    return { ...place, image: answer.image };
  }
  const naming = (image: ImagePreparation) => ({ ...i1, supersedes: image });

  test("is told to both, and the memory does not keep the files", async () => {
    const place = await refused();
    expect(place.notices().map(({ mark }) => mark)).toEqual(["1/refused", "1/refused"]);
    expect(place.declarations.size).toBe(0);
  });

  test("two name it at the same time: one more preparation, and each is of the one before", async () => {
    const place = await refused(twoSlots);
    const { images, image, world } = place;
    await until(place, () => isQuiet(place));
    work({ exitCode: 0 })(place);
    const answers = await Promise.all([
      images.obtain(naming(image)),
      images.obtain({ ...i2, supersedes: image }),
    ]);
    expect(answers).toMatchObject([waits("constructing"), waits("constructing")]);
    await until(place, () => imageOf(place).preparation.state === "ready");
    // It is still named, and it is not the one in force any more.
    expect(await images.obtain(naming(image))).toMatchObject({ image: { preparation: 2 } });
    expect(imageOf(place).former).toMatchObject([
      { number: 1, state: "refused", refusal: { output: "step 4" } },
    ]);
    expect(world.instances.size).toBe(3);
  });

  test("another owner names it while its machine still runs: only one constructs at a time", async () => {
    const place = await refused(twoSlots);
    const { images, image, world } = place;
    world.end = "does not arrive";
    expect(await images.obtain({ ...i2, supersedes: image })).toMatchObject(waits("constructing"));
    for (let turns = 0; turns < 10; turns += 1) {
      await place.round();
      await place.clock.advance(minute);
    }
    expect(world.instances.size).toBe(1);
    last(place).state = "deleted";
    world.end = "works";
    work({ exitCode: 0 })(place);
    await until(place, () => imageOf(place).preparation.state === "ready");
    expect(imageOf(place).preparation.number).toBe(2);
  });
});

describe("a failure", () => {
  const failed = (change: (place: Place) => void = () => {}) =>
    constructing((it) => {
      inWorld({ saving: "failure" })(it);
      change(it);
    });

  test("is told to its owner each time, and heard also from the answer", async () => {
    const place = await failed();
    const told = () =>
      place
        .notices()
        .map(({ mark }) => mark)
        .filter((mark) => mark.startsWith("1/"));
    await place.round();
    expect(told()).toEqual(["1/construct/failed", "1/construct/failed"]);
    expect(await place.images.obtain(i1)).toMatchObject(fails("provider-failure"));
    expect(told()).toEqual([]);
    await until(place, () => isQuiet(place));
    await place.images.obtain(i1);
    expect(told()).toEqual([]);
    await until(place, () => told().length > 0);
    expect(told()).toEqual(["1/construct/failed", "1/construct/failed"]);
  });

  test("is heard also before the record has what the end of the auxiliary means", async () => {
    const place = installation();
    const both = { ...place, ...place.create() };
    await both.images.obtain(i1);
    await both.round();
    place.world.creation = "failure";
    await both.round();
    expect(names(both)).toEqual(["settle"]);
    expect(await both.images.obtain(i1)).toMatchObject(fails("provider-failure"));
    expect(both.due()).toEqual([]);
  });

  test("comes from the auxiliary, and the slot ends first: nobody hears of it", async () => {
    const place = installation();
    const both = { ...place, ...place.create() };
    await both.images.obtain(i1);
    await both.round();
    place.world.creation = "failure";
    await both.round();
    endSlot(place);
    expect(names(both)).not.toContain("settle");
  });

  test("another owner takes the step over: only the first hears of it, and the second its own", async () => {
    const place = await failed(twoSlots);
    const { images, world } = place;
    await place.round();
    expect(await images.obtain(i2)).toMatchObject(waits("constructing"));
    await until(place, () => isQuiet(place) || names(place).join() === "advance");
    expect(await images.obtain(i1)).toMatchObject(fails("provider-failure"));
    expect(await images.obtain(i1)).toMatchObject(waits("constructing"));
    world.saving = "works";
    await until(place, () => imageOf(place).preparation.state === "ready");
    expect(await images.obtain(i2)).toMatchObject({ kind: "ready" });
  });

  test("the object is erased, and another owner constructs it again: the first still hears of its failure", async () => {
    const place = await before("verify");
    twoSlots(place);
    const { images, world } = place;
    world.objects.clear();
    world.creation = "failure";
    await until(place, () => isQuiet(place));
    world.creation = "works";
    expect(await images.obtain(i2)).toMatchObject(waits("constructing"));
    expect(imageOf(place)).toMatchObject({
      preparation: { number: 2, sponsor: { slot: "s2" } },
      former: [{ number: 1, state: "absent" }],
    });
    expect(await images.obtain(i1)).toMatchObject(fails("provider-failure"));
    expect(await images.obtain(i1)).toMatchObject(waits("constructing"));
    await until(place, () => imageOf(place).preparation.state === "ready");
    expect(await images.obtain(i2)).toMatchObject({ kind: "ready", image: { preparation: 2 } });
  });

  test("the first owner hears of its failure, and the notice of the second is still due", async () => {
    const place = await failed(twoSlots);
    const { images, world } = place;
    await place.round();
    await images.obtain(i2);
    world.saving = "works";
    await until(place, () => imageOf(place).preparation.step === "verify");
    const due = place.notices().length;
    expect(due).toBeGreaterThan(0);
    expect(await images.obtain(i1)).toMatchObject(fails("provider-failure"));
    expect(place.notices()).toHaveLength(due);
  });

  test("its slot ends before it is heard: nobody hears of it", async () => {
    const place = await failed();
    await place.round();
    await place.slots.end(s1);
    await until(place, () => place.allocations.get("s1")!.state === "ended");
    place.allocations.set("s3", {
      id: "s3",
      owner,
      provider: "main",
      state: "granted",
      since: "2026-12-28T09:00:00.000Z",
    });
    place.world.saving = "works";
    expect(await place.images.obtain({ ...i1, slot: "s3" })).toMatchObject(waits("constructing"));
    await until(place, () => imageOf(place).preparation.state === "ready");
  });
});

describe("a fall after each write, until the image does not serve or a failure is heard", () => {
  /** What Execution and the loop do: it asks until there is an end, and lets the slot go. */
  async function live(place: Place) {
    const process = place.create();
    process.recover();
    const both = { ...place, ...process };
    const kinds: string[] = [];
    for (let turns = 0; !/refused|slot|ready/.test(kinds.at(-1) ?? ""); turns += 1) {
      if (turns > 1000) throw new Error("it never ends");
      kinds.push((await process.images.obtain(i1)).kind);
      await process.round();
      await place.clock.advance(10_000);
    }
    await process.slots.end(s1);
    await until(both, () => isQuiet(both) && place.allocations.get("s1")!.state === "ended");
    return kinds.filter((kind) => kind === "failed").length;
  }

  test.each<{ what: string; begins: (place: Place) => void; state: string; failures: number }>([
    {
      what: "the script fails",
      begins: work({ exitCode: 3 }),
      state: "refused",
      failures: 0,
    },
    {
      what: "the contract is unmet",
      begins: ({ world }) => void (world.work.states["git"] = "missing"),
      state: "refused",
      failures: 0,
    },
    {
      what: "the first save is refused",
      begins: ({ world }) => {
        world.saving = "failure";
        const save = world.provider.save.bind(world.provider);
        world.provider.save = async (...input) => {
          const answer = await save(...input);
          world.saving = "works";
          return answer;
        };
      },
      state: "ready",
      failures: 1,
    },
    {
      what: "there is no quota to save until the time of the construction ends",
      begins: ({ world, clock }) => {
        world.saving = "limit";
        const save = world.provider.save.bind(world.provider);
        world.provider.save = async (...input) => {
          const answer = await save(...input);
          if (answer.kind === "refused") await clock.advance(31 * minute);
          world.saving = "works";
          return answer;
        };
      },
      state: "ready",
      failures: 0,
    },
  ])("$what", async ({ begins, state, failures }) => {
    function begin() {
      const place = installation();
      begins(place);
      return place;
    }
    const isWhole = (place: Place) => {
      expect(auxiliaries(place).map((auxiliary) => auxiliary[1])).not.toContain("running");
      expect(place.allocations.get("s1")!.state).toBe("ended");
      expect(imageOf(place)).toMatchObject({ preparation: { number: 1, state }, former: [] });
    };
    const whole = begin();
    expect(await live(whole)).toBe(failures);
    isWhole(whole);
    for (let done = 0; done < whole.writes.done; done += 1) {
      const place = begin();
      place.writes.last = done;
      await expect(live(place), `after ${done} writes`).rejects.toThrow("the process fell");
      Object.assign(place.writes, endless());
      await live(place);
      isWhole(place);
    }
  });
});
