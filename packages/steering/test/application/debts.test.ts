import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { sampleStop } from "@factory/execution/api-test/run-events";
import { urgent } from "@factory/shared/retry";
import { expect, test } from "vitest";
import { ended } from "../../src/domain/work/outcome.ts";
import {
  canceled,
  interrupted,
  knownRun,
  registered,
  reserved,
  resumed,
  spentOf,
  type Work,
} from "../../src/domain/work/work.ts";
import { over, spent } from "../runs.ts";
import { minute } from "./installation.ts";
import { running } from "./working.ts";

const now = "2026-12-26T10:00:00.000Z";
const cause = { code: "one", text: "one" };
const balance = { minutes: 60, costMicroUsd: 1_000_000 };
const heldBy = (code: string, stop: string) => {
  const { causes, ...held } = sampleStop("native-held");
  return { ...held, stop, causes: causes.map((each) => ({ ...each, fact: { code, text: code } })) };
};

/** What each neighbor was asked for, in order. `after`: what happens once it did it, and before it answers. */
async function listening() {
  const place = await running();
  const { execution, engineering, resources, kept, unit } = place;
  const calls: string[] = [];
  const hearing = { after: async () => {} };
  const { runControl, runReserve, stopActs, runUnits } = execution;
  for (const [subject, name, call] of [
    [runControl, "setLevel", "setLevel"],
    [runReserve, "set", "set"],
    [stopActs, "checkAgain", "checkAgain"],
    [runUnits, "end", "Execution: end"],
    [engineering.workUnits, "end", "Engineering: end"],
    [resources.slots, "end", "Resources: end"],
  ] as const) {
    const real = (subject as unknown as Record<string, (request: object) => Promise<object>>)[
      name
    ]!;
    Object.assign(subject, {
      async [name](request: object) {
        const answer = await real.call(subject, request);
        calls.push(`${call} ${JSON.stringify(request)}`);
        await hearing.after();
        return answer;
      },
    });
  }
  engineering.workUnits.define("d", sampleDefinition().targets);
  const target = Object.keys(sampleDefinition().targets)[0]!;
  await engineering.workUnits.register({
    unit,
    definition: "d",
    target,
    ticketSlug: "a",
    footer: "",
  });
  return {
    ...place,
    calls,
    hearing,
    change: (step: (work: Work) => Work) => kept.works.set(unit, step(kept.works.get(unit)!)),
    objectOf: (receiver: string) => `work-debts/${unit}/${receiver}`,
  };
}
type Place = Awaited<ReturnType<typeof listening>>;

/** One thing for each receiver, and two when the second comes from the first. Any step may be repeated from its beginning. */
const story = ({
  stopActs,
  unit,
}: { readonly unit: string } & Pick<Place["execution"], "stopActs">) => {
  const stop = stopActs.stopRun("r1", ["native-held"]);
  const head = { unit, run: "r1", at: now };
  type Process = ReturnType<Place["create"]>;
  const steps: readonly ((process: Process, change: Place["change"]) => Promise<unknown>)[] = [
    (process) =>
      process.runEvents.stopOpened({ ...head, number: 1, stop: heldBy("not-authorized", stop) }),
    (process) => process.control(),
    (process) => process.settle(),
    async (process, change) => {
      change((work) =>
        work.currentRun!.reserve.version > 1 ? work : interrupted(reserved(work, balance), now),
      );
      await process.settle();
    },
    (process) => process.settle(),
    (process) => process.runEndings.ended({ ...head, number: 2, spent, retained: null }),
    (process) => process.settle(),
    async (process, change) => {
      change((work) =>
        work.status === "ended" ? work : ended(canceled(registered(work, "b"), cause), now),
      );
      await process.settle();
    },
    (process) => process.settle(),
  ];
  return steps;
};

async function tell(place: Place) {
  const { writes, execution, unit, change } = place;
  let process = place.process;
  let falls = 0;
  for (const step of story({ ...execution, unit }))
    for (;;) {
      try {
        await step(process, change);
        break;
      } catch (error) {
        if ((error as Error).message !== "the process fell") throw error;
        falls += 1;
        writes.last = Number.POSITIVE_INFINITY;
        place.hearing.after = async () => {};
        process = place.create();
      }
    }
  expect(process.owed()).toEqual([]);
  const { debts, currentRun, status } = place.work();
  expect(debts.queue).toEqual([]);
  // What removes the label, and the comment: once each.
  expect(place.ticket()).toMatchObject({ open: null, effects: [{}, {}, {}] });
  expect([currentRun, status]).toEqual([null, "ended"]);
  expect(spentOf(place.work())).toEqual(spent);
  return falls;
}
/** Each thing once, however many times it was said. `act`: any, but always the same. */
function heard({ calls }: Place) {
  const acts = new Set(calls.flatMap((call) => /act\d+/.exec(call)?.[0] ?? []));
  expect(acts.size).toBe(1);
  return calls
    .filter((call, index) => call !== calls[index - 1])
    .map((call) => call.replace(/act\d+/, "act"));
}
const orders = (unit: string) => [
  'checkAgain {"run":"r1","stop":"p1","act":"act"}',
  'setLevel {"run":"r1","version":1,"level":"interrupted"}',
  'set {"run":"r1","version":2,"minutes":60,"costMicroUsd":1000000}',
  `Resources: end {"id":"allocation of r1","owner":{"type":"work","unit":"${unit}"}}`,
  `Engineering: end {"unit":"${unit}","endedAt":"${now}"}`,
  `Execution: end {"unit":"${unit}","endedAt":"${now}"}`,
];
/** The records that the story makes: one for each event, order and answer. */
const writesOfStory = 11;
const callsOfStory = 6;

test("every debt goes out once, in order", async () => {
  const place = await listening();
  place.writes.done = 0;
  expect(await tell(place)).toBe(0);
  expect(heard(place)).toEqual(orders(place.unit));
  expect(place.calls).toHaveLength(callsOfStory);
  expect(place.writes.done).toBe(writesOfStory);
  expect(place.execution.runUnits.ended).toEqual(new Map([[place.unit, now]]));
});

test.for(Array.from({ length: writesOfStory }, (_, last) => last))(
  "a fall after %i writes: every debt goes out all the same, in order",
  async (last) => {
    const place = await listening();
    place.writes.done = 0;
    place.writes.last = last;
    expect(await tell(place)).toBe(1);
    expect(heard(place)).toEqual(orders(place.unit));
    expect(place.calls).toHaveLength(callsOfStory);
  },
);

test.for(Array.from({ length: callsOfStory }, (_, index) => index + 1))(
  "a fall after the receiver did what the call %i asks for, and before the answer: it is asked for again as it was",
  async (last) => {
    const place = await listening();
    const { calls, hearing, writes } = place;
    hearing.after = async () => {
      if (calls.length === last) writes.last = writes.done;
    };
    expect(await tell(place)).toBe(1);
    expect(heard(place)).toEqual(orders(place.unit));
    expect(calls).toHaveLength(callsOfStory + 1);
  },
);

const isInterrupted = (work: Work) => interrupted(work, now);
const levels = (calls: readonly string[]) =>
  calls.filter((call) => call.startsWith("setLevel")).map((call) => /"version".*/.exec(call)![0]);

test("a level that changes three times before anybody tells it: only the last one goes out", async () => {
  const { process, change, calls, objectOf } = await listening();
  change((work) => canceled(resumed(isInterrupted(work)), cause));
  expect(await process.settle()).toHaveLength(1);
  expect(levels(calls)).toEqual(['"version":3,"level":"ended"}']);
  expect(process.owed()).not.toContainEqual([objectOf("execution"), expect.anything()]);
});

test("a level that changes three times while Execution does not answer: then only the last one goes out", async () => {
  const { process, change, calls, hearing, execution, work } = await listening();
  change(isInterrupted);
  hearing.after = async () => {
    hearing.after = async () => {};
    for (const step of [resumed, isInterrupted, (each: Work) => canceled(each, cause)])
      change(step);
  };
  await process.settle();
  // What was confirmed is the one that went out, and not the one of now.
  expect(work().currentRun).toMatchObject({ version: 4, confirmed: 1 });
  await process.settle();
  expect(levels(calls)).toEqual([
    '"version":1,"level":"interrupted"}',
    '"version":4,"level":"ended"}',
  ]);
  expect(execution.runControl.levels.get("r1")).toEqual({ version: 4, level: "ended" });
  expect(await process.settle()).toEqual([]);
});

test("one that is not taken for now is asked for again in 60 s, and gives place at once to one that is stricter", async () => {
  const { process, change, execution, unit, objectOf } = await listening();
  const { signal } = new AbortController();
  change((work) => resumed(isInterrupted(work)));
  execution.runControl.isStopping = true;
  execution.runControl.levels.set("r1", { version: 1, level: "interrupted" });
  const loose = [objectOf("execution"), "level 2 r1"];
  expect(process.owed()).toEqual([loose]);
  expect(await process.pay(unit, "execution", signal)).toEqual({ waitSeconds: 60 });
  expect(process.owed()).toEqual([loose]);

  const setLevel = execution.runControl.setLevel.bind(execution.runControl);
  execution.runControl.setLevel = async (request) => {
    change((work) => canceled(work, cause));
    return await setLevel(request);
  };
  expect(await process.pay(unit, "execution", signal)).toBeUndefined();
  expect(process.owed()).toEqual([[objectOf("execution"), "level 3 r1"]]);
  await process.settle();
  expect(execution.runControl.levels.get("r1")).toEqual({ version: 3, level: "ended" });
});

test("one that fails is a defect, unless something else took its place in the meantime", async () => {
  const { process, change, execution, unit } = await listening();
  const { signal } = new AbortController();
  let meanwhile = () => {};
  execution.runControl.setLevel = async () => {
    meanwhile();
    throw new Error("Execution broke");
  };
  change(isInterrupted);
  await expect(process.pay(unit, "execution", signal)).rejects.toThrow("Execution broke");
  meanwhile = () => change((work) => canceled(work, cause));
  expect(await process.pay(unit, "execution", signal)).toBeUndefined();
});

test("who does not answer does not keep the Controller from stopping, and is asked again after it", async () => {
  const { process, change, execution, unit, work } = await listening();
  const { runControl } = execution;
  const setLevel = runControl.setLevel.bind(runControl);
  runControl.setLevel = () => new Promise(() => {});
  change(isInterrupted);
  const stopping = new AbortController();
  const paying = process.pay(unit, "execution", stopping.signal);
  stopping.abort();
  expect(await paying).toBeUndefined();
  expect(work().currentRun).toMatchObject({ version: 1, confirmed: 0 });
  runControl.setLevel = setLevel;
  await process.settle();
  expect(work().currentRun).toMatchObject({ confirmed: 1 });
  expect(await process.pay(unit, "execution", stopping.signal)).toBeUndefined();
});

test("an order that comes between the look that found a debt and its turn goes out by its own name, in the series of what cannot wait", async () => {
  const { process, change, objectOf, calls } = await listening();
  const { signal } = new AbortController();
  change((work) => reserved(work, balance));
  const [found] = process.plan(objectOf("execution")).due;
  change(isInterrupted);
  expect(await found!.run(signal)).toBeUndefined();
  expect(calls).toEqual([]);
  const { due } = process.plan(objectOf("execution"));
  expect(due).toMatchObject([{ name: "pay level 1 r1", series: urgent }]);
});

test("who does not answer holds nothing that comes after: in 10 s it is a defect, or the order to stop takes its place", async () => {
  const { process, change, execution, unit, clock, objectOf } = await listening();
  const { signal } = new AbortController();
  execution.runReserve.set = () => new Promise(() => {});
  async function pay() {
    const answer = process.pay(unit, "execution", signal).catch((error: Error) => error.message);
    await clock.advance(10_000);
    return await answer;
  }
  change((work) => reserved(work, balance));
  expect(await pay()).toBe(`reserve 2 r1 of the Work ${unit} had no answer in 10 s`);
  expect(process.owed()).toEqual([[objectOf("execution"), "reserve 2 r1"]]);

  const paying = pay();
  change((work) => canceled(work, cause));
  expect(await paying).toBeUndefined();
  await process.pay(unit, "execution", signal);
  expect(execution.runControl.levels.get("r1")).toEqual({ version: 1, level: "ended" });
});

test.for<[string, (work: Work) => Work]>([
  ["a level", isInterrupted],
  ["a reserve", (work) => reserved(work, balance)],
])(
  "%s that comes after the end of the run: it is over, and its last event completes it",
  async ([, step]) => {
    const { process, change, execution, work, unit } = await listening();
    const final = { kind: "final", ...over } as const;
    execution.runControl.finals.set("r1", final);
    execution.runReserve.finals.set("r1", final);
    change(step);
    await process.settle();
    const said = { over, stops: [], allocation: "allocation of r1", ending: null };
    expect(work().currentRun).toBeNull();
    expect(knownRun(work(), "r1")).toMatchObject(said);
    expect(work().debts.queue).toMatchObject([{ to: "ticket", kind: "run-over", run: "r1" }]);
    // The allocation may be keeping what nobody could save: only the event tells.
    expect(process.owed()).toEqual([]);

    const retained = { allocation: "allocation of r1", episode: "e1", cause };
    await process.runEndings.ended({ unit, run: "r1", number: 1, at: now, spent, retained });
    expect(knownRun(work(), "r1")).toMatchObject({ ...said, ending: { end: null, retained } });
    expect(spentOf(work())).toEqual(spent);
    expect(process.owed()).toEqual([]);
  },
);

test("an identity that is of something else, and a reserve in the wrong form, are defects, and stay owed", async () => {
  const { process, change, execution, resources, unit, objectOf } = await listening();
  const { signal } = new AbortController();
  change((work) => reserved(work, { minutes: 0.5, costMicroUsd: 0 }));
  await expect(process.pay(unit, "execution", signal)).rejects.toThrow(
    "reserve 2 r1 of the Work " + unit + " was refused: um valor não é um número inteiro",
  );
  const owner = { type: "work", unit: "another" } as const;
  await resources.slots.request({ id: "allocation of r1", owner });
  const allocation = "allocation of r1";
  await process.runEvents.environmentReleased({ unit, run: "r1", number: 1, at: now, allocation });
  await expect(process.pay(unit, "resources", signal)).rejects.toThrow(
    "was asked for before as something else",
  );
  expect(process.owed()).toEqual([
    [objectOf("execution"), "reserve 2 r1"],
    [objectOf("resources"), "1"],
  ]);
  expect(execution.runReserve.reserves.size).toBe(0);
});

test("the authorization comes back twice: each stop is checked again once, with the same act", async () => {
  const place = await listening();
  const { process, execution, unit, clock, calls, work, tracker } = place;
  const { stopActs } = execution;
  const [one, other] = [
    stopActs.stopRun("r1", ["native-held"]),
    stopActs.stopRun("r1", ["native-held"]),
  ];
  const head = { unit, run: "r1", at: now };
  const checked = () => calls.filter((call) => call.startsWith("checkAgain"));
  async function cycle(answers: boolean) {
    tracker.refuse = () => (answers ? null : { kind: "failed", notBefore: null });
    await clock.advance(15 * minute);
    await process.look();
    await process.control();
    await process.control();
    await process.settle();
    await process.settle();
  }
  await cycle(false);
  const stop = heldBy("authorization-inconclusive", one);
  await process.runEvents.stopOpened({ ...head, number: 1, stop });
  await cycle(false);
  // It did not come back, although the Installation lets everything be sent.
  await process.checkAgain(unit);
  expect(checked()).toEqual([]);
  expect(knownRun(work(), "r1").stops).toMatchObject([{ act: null }]);

  await cycle(true);
  const { act } = knownRun(work(), "r1").stops[0]!;
  expect(checked()).toEqual([`checkAgain ${JSON.stringify({ run: "r1", stop: one, act })}`]);
  // The stop is told again, and another one opens.
  await cycle(false);
  await process.runEvents.stopOpened({ ...head, number: 2, stop });
  await process.runEvents.stopOpened({ ...head, number: 3, stop: heldBy("not-authorized", other) });
  await cycle(true);
  await cycle(true);
  expect(checked()).toHaveLength(2);
  expect(checked()[1]).toContain(`"stop":"${other}"`);
});

test("what the stop of the Installation held is checked again when something may be sent", async () => {
  const { process, execution, operatingCondition, unit, calls, work } = await listening();
  const stop = execution.stopActs.stopRun("r1", ["native-held"]);
  operatingCondition.isStopping = true;
  const opened = { unit, run: "r1", number: 1, at: now, stop: heldBy("operating-condition", stop) };
  await process.runEvents.stopOpened(opened);
  expect(await process.checkAgain(unit)).toEqual({ waitSeconds: 60 });
  expect(knownRun(work(), "r1").stops).toMatchObject([{ act: null }]);
  operatingCondition.isStopping = false;
  expect(await process.checkAgain(unit)).toBeUndefined();
  await process.settle();
  expect(calls).toHaveLength(1);
  expect(await process.control()).toEqual([]);
});

test("what a run wants the team to see stays after its end, and there is nothing to check again", async () => {
  const { process, work, unit } = await listening();
  const show = [{ kind: "alerts", alerts: ["O teste de carga não rodou."] }] as const;
  const end = { outcome: "needsIntervention", show } as const;
  await process.runEndings.concluded({
    unit,
    run: "r1",
    number: 1,
    at: now,
    end,
    spent,
  });
  expect(knownRun(work(), "r1")).toMatchObject({
    over: { outcome: "concluded" },
    ending: { end, retained: null },
  });
  const before = work();
  await process.checkAgain(unit);
  expect(work()).toBe(before);
});

test("an event of a unit that never had a Work, or whose record is damaged, is not taken", async () => {
  const { process, kept, unit } = await listening();
  const event = { run: "r1", number: 1, at: now, need: "need-1" };
  await expect(process.runEvents.environmentNeeded({ ...event, unit: "another" })).rejects.toThrow(
    "cannot be read",
  );
  kept.damaged.add(`work/${unit}`);
  await expect(process.runEvents.environmentNeeded({ ...event, unit })).rejects.toThrow(
    "cannot be read",
  );
  expect(() => process.nextTo(unit, "execution")).toThrow("cannot be read");
});
