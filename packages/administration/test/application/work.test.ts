import { setImmediate } from "node:timers/promises";
import { describe, expect, test, vi } from "vitest";
import { installationChangesStandIn } from "../../api-test/installation-changes.ts";
import { safeStopStandIn } from "../../api-test/safe-stop.ts";
import { createControl } from "../../src/application/control.ts";
import { createWork } from "../../src/application/work.ts";
import { recordsInMemory } from "../doubles/records.ts";
import { endless } from "../doubles/writes.ts";

const items = [{ subject: "Sandbox S3", cause: "não terminou", action: "espere" }];
const pending = { kind: "pending", items } as const;
const inconclusive = { kind: "inconclusive", reason: "o registro não pode ser lido" } as const;
const notAsked = (participant: string) => ({
  participant,
  answer: "not-asked",
  items: [],
  reason: null,
});
const isPending = (participant: string) => ({
  participant,
  answer: "pending",
  items,
  reason: null,
});

/** Execution and Resources take part in the notices and in the stop. */
function installation() {
  const writes = endless();
  const { configurations, controls, records, kept } = recordsInMemory(writes);
  const changes = {
    execution: installationChangesStandIn(),
    resources: installationChangesStandIn(),
  };
  const stops = { execution: safeStopStandIn(), resources: safeStopStandIn() };
  /** What was recorded of the stop, at each `exit`. */
  const exits: string[] = [];
  const time = { now: "2026-12-24T22:00:00.000Z" };
  const now = () => time.now;
  /** Again over the same records, as after a restart. */
  const create = () => ({
    work: createWork({
      installationChanges: changes,
      safeStop: stops,
      controls,
      records,
      now,
      exit: () => void exits.push(kept.control.stop),
    }),
    control: createControl({
      controls,
      records,
      mode: "controller",
      now,
      wake: () => {},
    }),
  });
  let applied = 0;
  /** The team applies a Configuration, which may be with the Controller stopped. */
  const apply = () => {
    applied += 1;
    const [number, at, author] = [applied, time.now, "ops"];
    configurations.create(
      {
        aggregate: { number, at, author, document: "{}" },
        answer: { kind: "applied" },
        records: [{ kind: "change" }],
      },
      { id: `1-${number}`, at, author, act: "apply", input: {} },
    );
  };
  return { writes, kept, changes, stops, exits, time, create, apply };
}

type Work = ReturnType<typeof createWork>;

const dueOf = (work: Work) => work.objects().flatMap((object) => work.plan(object).due);
const marksOf = (work: Work) => dueOf(work).map(({ name, mark }) => [name, mark]);

/** Begins what is due of every object together, as the loop does, and waits for all of it. */
const round = async (work: Work) =>
  await Promise.allSettled(dueOf(work).map((operation) => operation.run()));

/** The stop began, and both of them know. What is left is to confirm it. */
async function stopping() {
  const all = installation();
  const { work, control } = all.create();
  control.stopRequested();
  await round(work);
  const confirm = () => work.plan("stop").due[0]!.run();
  return { ...all, work, control, confirm };
}

describe("telling the participants", () => {
  test("one that breaks does not delay the other, and is told again", async () => {
    const { changes, kept, create, apply } = installation();
    const { work } = create();
    const telling = vi.spyOn(changes.execution, "changed").mockRejectedValue(new Error("broken"));
    apply();

    await round(work);
    expect(kept.noted).toEqual(new Map([["resources", 1]]));
    expect(marksOf(work)).toEqual([["announce", "1"]]);

    telling.mockRestore();
    await round(work);
    expect(marksOf(work)).toEqual([]);
  });

  test("two changes before the answer leave one notice", async () => {
    const { changes, kept, create, apply } = installation();
    const { work } = create();
    apply();
    apply();

    expect(marksOf(work)).toEqual([
      ["announce", "2"],
      ["announce", "2"],
    ]);
    await round(work);
    expect(marksOf(work)).toEqual([]);
    expect(changes.execution.told).toBe(1);
    expect(kept.noted.get("execution")).toBe(2);
  });

  test("the answer to a change that comes after the next one is not of the next one", async () => {
    const { changes, kept, create, apply } = installation();
    const { work } = create();
    for (let change = 1; change <= 7; change += 1) apply();
    const late = Promise.withResolvers<{ kind: "noted" }>();
    changes.execution.answer = late.promise;
    const running = round(work);
    apply();
    late.resolve({ kind: "noted" });
    await running;

    expect(kept.noted.get("execution")).toBe(7);
    expect(marksOf(work)).toEqual([
      ["announce", "8"],
      ["announce", "8"],
    ]);
  });
});

test("what is due has the same mark at any instant, until something is recorded", () => {
  const { time, create, apply } = installation();
  const { work, control } = create();
  apply();
  control.stopRequested();
  apply();
  const marks = marksOf(work);
  time.now = "2026-12-24T23:00:00.000Z";

  expect(marks).toEqual([
    ["announce", "3"],
    ["announce", "3"],
    ["confirm", "2"],
  ]);
  expect(marksOf(work)).toEqual(marks);
});

describe("confirming the stop", () => {
  test("who did not answer the notice of this stop is not asked", async () => {
    const { kept, stops, exits, create, apply } = installation();
    const { work, control } = create();
    apply();
    await round(work);
    control.stopRequested();
    kept.noted.set("resources", 2);

    // Execution answered the change before.
    expect(await work.plan("stop").due[0]!.run()).toEqual({ waitSeconds: 2 });
    expect(stops.execution.asked).toBe(0);
    expect(work.waiting()).toEqual([notAsked("execution")]);
    expect(kept.control.stop).toBe("stopping");
    expect(exits).toEqual([]);
  });

  test.each([
    { answer: pending, shown: isPending("resources") },
    {
      answer: inconclusive,
      shown: {
        participant: "resources",
        answer: "inconclusive",
        items: [],
        reason: "o registro não pode ser lido",
      },
    },
  ])("one that answers `$answer.kind` holds it", async ({ answer, shown }) => {
    const { kept, stops, exits, work, confirm } = await stopping();
    stops.resources.answer = answer;

    expect(await confirm()).toEqual({ waitSeconds: 2 });
    expect(work.waiting()).toEqual([shown]);
    expect(kept.control.stop).toBe("stopping");
    expect(exits).toEqual([]);
  });

  test("one that breaks holds it, and what each one said last still shows", async () => {
    const { kept, stops, exits, work, confirm } = await stopping();
    stops.execution.answer = inconclusive;
    stops.resources.answer = pending;
    await confirm();
    stops.execution.answer = pending;
    vi.spyOn(stops.resources, "check").mockRejectedValue(new Error("broken"));

    await expect(confirm()).rejects.toThrow("broken");
    expect(work.waiting()).toEqual([isPending("execution"), isPending("resources")]);
    expect(kept.control.stop).toBe("stopping");
    expect(exits).toEqual([]);
  });

  test("both break, and no error is lost", async () => {
    const { stops, confirm } = await stopping();
    vi.spyOn(stops.execution, "check").mockRejectedValue(new Error("one"));
    vi.spyOn(stops.resources, "check").mockRejectedValue(new Error("two"));

    await expect(confirm()).rejects.toMatchObject({
      suppressed: { message: "one" },
      error: { message: "two" },
    });
  });

  test("a confirmation does not hold for the next round", async () => {
    const { kept, stops, exits, work, confirm } = await stopping();
    stops.execution.answer = pending;
    await confirm();
    expect(work.waiting()).toEqual([isPending("execution")]);

    stops.execution.answer = { kind: "confirmed" };
    vi.spyOn(stops.resources, "check").mockRejectedValue(new Error("broken"));
    await expect(confirm()).rejects.toThrow("broken");
    expect(work.waiting()).toEqual([notAsked("resources")]);
    expect(kept.control.stop).toBe("stopping");
    expect(exits).toEqual([]);
  });

  test("one that takes long holds it, and what the other said already shows", async () => {
    const { kept, stops, exits, work, confirm } = await stopping();
    const late = Promise.withResolvers<{ kind: "confirmed" }>();
    stops.execution.answer = late.promise;
    stops.resources.answer = pending;
    const confirming = confirm();
    await setImmediate();
    expect(work.waiting()).toEqual([notAsked("execution"), isPending("resources")]);
    late.resolve({ kind: "confirmed" });

    expect(await confirming).toEqual({ waitSeconds: 2 });
    expect(work.waiting()).toEqual([isPending("resources")]);
    expect(kept.control.stop).toBe("stopping");
    expect(exits).toEqual([]);
  });

  test("all confirm: it is recorded, and then the assembly is told, once", async () => {
    const { kept, exits, time, work, confirm, apply } = await stopping();
    kept.failures.add("stop");
    time.now = "2026-12-24T22:00:16.000Z";
    // Nobody answered this change, and it is not the one of the stop.
    apply();
    await confirm();

    expect(kept.control).toMatchObject({ stop: "confirmed", confirmedAt: time.now });
    expect(kept.failures.size).toBe(0);
    expect(work.plan("stop").due).toEqual([]);
    expect(work.waiting()).toEqual([]);
    expect(exits).toEqual(["confirmed"]);
  });
});

/** The questions to the other modules, from the order to stop until the end. */
const questions = [
  { module: "execution", act: "changed" },
  { module: "resources", act: "changed" },
  { module: "execution", act: "check" },
  { module: "resources", act: "check" },
] as const;

/** Calls `event` when the question arrives, before its answer. */
function during(
  { changes, stops }: ReturnType<typeof installation>,
  { module, act }: (typeof questions)[number],
  event: () => void,
) {
  const original =
    act === "changed" ? vi.spyOn(changes[module], "changed") : vi.spyOn(stops[module], "check");
  original.mockImplementationOnce(async () => {
    event();
    return { kind: act === "changed" ? "noted" : "confirmed" } as never;
  });
}

/** Orders the stop, and goes on until the end or until the process falls. */
async function stopWhole({ work, control }: ReturnType<ReturnType<typeof installation>["create"]>) {
  control.stopRequested();
  for (let rounds = 0; rounds < 5; rounds += 1) await round(work);
}

/** After a fall, the team applies a Configuration, the Controller starts, and the stop is ordered again. */
async function again({ writes, kept, exits, create, apply }: ReturnType<typeof installation>) {
  Object.assign(writes, endless());
  exits.length = 0;
  const { changes } = kept;
  const wasRunning = kept.control.stop === "running";
  apply();
  const next = create();
  await next.control.recover();
  await round(next.work);
  const now = changes + (wasRunning ? 1 : 2);
  expect(kept).toMatchObject({ control: { stop: "running" }, changes: now });
  expect(kept.noted).toEqual(
    new Map([
      ["execution", now],
      ["resources", now],
    ]),
  );
  expect(exits).toEqual([]);

  await stopWhole(next);
  expect(kept).toMatchObject({ control: { stop: "confirmed" }, changes: now + 1 });
  expect(exits).toEqual(["confirmed"]);
}

describe("a fall, from the order to stop until the end", () => {
  test.each([0, 1, 2, 3, 4])("after %i of the 4 writes", async (last) => {
    const all = installation();
    const { writes, kept, exits, create } = all;
    writes.last = last;
    await stopWhole(create()).catch(() => {});

    expect(writes.done).toBe(last);
    expect(kept.changes).toBe(last === 0 ? 0 : 1);
    expect(kept.noted.size).toBe(Math.min(Math.max(last - 1, 0), 2));
    expect(exits).toEqual(last === 4 ? ["confirmed"] : []);
    await again(all);
  });
});

describe.each(questions)("while $module answers `$act`", (question) => {
  test("the team applies a Configuration, and the stop ends once", async () => {
    const all = installation();
    const { kept, exits, create, apply } = all;
    during(all, question, apply);
    await stopWhole(create());

    expect(kept).toMatchObject({ control: { stop: "confirmed", stopChange: 1 }, changes: 2 });
    expect(kept.noted).toEqual(
      new Map([
        ["execution", 2],
        ["resources", 2],
      ]),
    );
    expect(exits).toEqual(["confirmed"]);
  });

  test("the host asks to stop again, and nothing changes", async () => {
    const all = installation();
    const { kept, exits, create } = all;
    const created = create();
    during(all, question, () => created.control.stopRequested());
    await stopWhole(created);

    expect(kept).toMatchObject({ control: { stop: "confirmed", stopChange: 1 }, changes: 1 });
    expect(exits).toEqual(["confirmed"]);
  });
});
