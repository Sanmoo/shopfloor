import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { sampleChange } from "@factory/engineering/api-test/change-situation";
import { sampleReadiness } from "@factory/engineering/api-test/readiness-situation";
import { sampleSituation } from "@factory/execution/api-test/run-situation";
import { internalFailure, urgent } from "@factory/shared/retry";
import { describe, expect, test } from "vitest";
import { limited } from "../../src/domain/work/due.ts";
import { canceled, interrupted } from "../../src/domain/work/work.ts";
import { at, minute } from "./installation.ts";
import { type Queueing, queueing } from "./queueing.ts";

const { signal } = new AbortController();
const cause = { code: "one", text: "one" };

/** The ticket 41 has its slot, and its run is still to be asked for. */
async function prepared(...numbers: readonly number[]) {
  const place = await queueing(41, ...numbers);
  const { process, workOf } = place;
  await process.contest();
  const { run, allocation } = workOf(41).start!;
  const object = `start/${run}`;
  return {
    ...place,
    run,
    allocation,
    /** The loop has something to do for it. */
    advance: () => process.plan(object).due[0]!,
  };
}

test("a run begins with all that was bound, all that is left, and the title that was captured", async () => {
  const { process, rest, execution, run, allocation, unitOf, workOf, issueOf, pass, calls } =
    await prepared();
  // Whoever opened the ticket changes it after the team approved it.
  issueOf(41).title = "Do something else";
  await pass();
  await rest(process);
  const { limits } = sampleDefinition().processes["standard"]!;
  const { request } = execution.workRuns.runs.get(run)!;
  expect(request).toEqual({
    run,
    unit: unitOf(41),
    definition: `acme/factory-definition@${"1".repeat(40)}`,
    process: "standard",
    targets: [{ repository: "acme/a", name: "a" }],
    reserve: limits,
    allowedDestinations: [],
    allocation,
    files: [{ path: "request/ticket.json", text: expect.any(String) }],
  });
  expect(JSON.parse(request.files[0]!.text)).toEqual({
    source: "a-issues",
    reference: "acme/a#41",
    title: "Ticket 41",
    url: "https://github.com/acme/a#41",
  });
  expect(workOf(41)).toMatchObject({
    registration: "done",
    start: null,
    currentRun: { run, level: "free" },
    shown: { code: "running" },
  });
  expect(calls.map(({ name }) => name)).toEqual(["request", "register", "implement"]);
});

test("what the target allows goes with the run, and what the Work already spent does not", async () => {
  const { process, rest, execution, endRun, kept, ticketOf, issueOf, pass, workOf } =
    await prepared();
  await rest(process);
  await endRun(41);
  const ticket = ticketOf(issueOf(41))!;
  const { open } = ticket;
  const binding = { ...open!.binding, allowedDestinations: ["claude-bridge"] };
  const [id] = [...kept.tickets].find(([, each]) => each === ticket)!;
  kept.tickets.set(id, { ...ticket, open: { ...open!, binding } });
  // Its source left the Definition.
  kept.sources = kept.sources.map((source) => ({ ...source, name: null }));
  await pass();
  await rest(process);
  const { request } = execution.workRuns.runs.get(workOf(41).currentRun!.run)!;
  expect(request).toMatchObject({
    allowedDestinations: [["claude-bridge"]],
    reserve: { minutes: 90, costMicroUsd: 16_800_000 },
  });
  expect(JSON.parse(request.files[0]!.text)).toMatchObject({ source: null });
  expect(workOf(41).currentRun!.reserve).toMatchObject(request.reserve);
});

describe("what happens while a step waits", () => {
  const changes: Readonly<Record<string, (place: Queueing) => void>> = {
    "the label goes away": ({ issueOf }) => void (issueOf(41).labels = []),
    "the ticket is closed": ({ issueOf }) => void (issueOf(41).isOpen = false),
    "somebody interrupts it": ({ change }) =>
      change(41, (work) => interrupted(work, at("10:00:00"))),
  };
  /** The question to the Installation comes before each of the two halves. */
  const moments = ["the first question", "the registration", "the last question"] as const;
  const cases = Object.entries(changes).flatMap(([name, happen]) =>
    moments.map((moment) => ({ name, happen, moment })),
  );

  /** `index`: of the calls with this name, from 0. */
  async function happening(place: Queueing, step: () => void, name: string, index: number) {
    let count = 0;
    await place.clock.advance(minute - 1);
    place.during.before = async (call) => {
      if (call !== name || (count += 1) !== index + 1) return;
      step();
      await place.clock.advance(1);
      // The cycle records what it read, and the Work did not take it on yet.
      await place.process.look();
    };
    await place.process.start();
    place.during.before = async () => {};
  }

  test.for(cases)(
    "$name during $moment: the run does not begin, and the slot is of the next one",
    async ({ happen, moment }) => {
      const place = await prepared(42);
      const { process, rest, open, asked, expectOwned } = place;
      const isRegistering = moment === "the registration";
      const [name, index] = isRegistering
        ? ["register", 0]
        : ["check", moments.indexOf(moment) / 2];
      await happening(place, () => happen(place), name as string, index as number);
      expect(asked("implement")).toEqual([]);
      expect(asked("register")).toEqual(
        moment === "the first question" ? [] : [[41, "registered"]],
      );
      await rest(process);
      expect(asked("end")).toEqual([[41, "ended"]]);
      expect(open()).toEqual([42]);
      await expectOwned();
    },
  );

  test("the label goes away when the request is already on its way: Execution ends the run, and only its end frees the slot", async () => {
    const place = await prepared(42);
    const { process, rest, open, asked, endRun, execution, run } = place;
    await happening(place, () => void (place.issueOf(41).labels = []), "implement", 0);
    await rest(process);
    expect(execution.runControl.levels.get(run)).toEqual({ version: 1, level: "ended" });
    expect([open(), asked("end")]).toEqual([[41], []]);
    await endRun(41);
    await rest(process);
    expect([open(), asked("end")]).toEqual([[42], [[41, "ended"]]]);
  });
});

test("the Work is interrupted while the file is read: Engineering does not hear of the unit", async () => {
  const { process, rest, files, change, asked, open, workOf } = await prepared(42);
  const get = files.get.bind(files);
  files.get = (digest) => {
    files.get = get;
    change(41, (work) => interrupted(work, at("10:00:00")));
    return get(digest);
  };
  await process.start();
  expect([asked("register"), workOf(41).registration]).toEqual([[], "none"]);
  await rest(process);
  expect(open()).toEqual([42]);
});

test("the label goes away between two tries of the same request: it does not go out before Execution has the order to end", async () => {
  const place = await prepared();
  const { process, execution, advance, asked, during, issueOf, clock, run } = place;
  const { workRuns } = execution;
  const implement = workRuns.implement.bind(workRuns);
  workRuns.implement = async () => {
    throw new Error("the process fell");
  };
  await expect(advance().run(signal)).rejects.toThrow("the process fell");
  workRuns.implement = implement;
  await clock.advance(minute - 1);
  issueOf(41).labels = [];
  during.before = async (name) => {
    if (name !== "check") return;
    during.before = async () => {};
    await clock.advance(1);
    await process.look();
  };
  await process.start();
  expect(asked("implement")).toEqual([]);
  expect(process.plan(`start/${run}`).due).toEqual([]);
  await place.rest(process);
  expect(asked("implement")).toEqual([[41, "already-ended"]]);
  await place.expectOwned();
});

test("the limit changes between two tries of the same request: it goes out again as it was, and the new reserve goes by itself", async () => {
  const { process, rest, execution, advance, change, workOf, run } = await prepared();
  const { workRuns, runReserve } = execution;
  const implement = workRuns.implement.bind(workRuns);
  const sent: unknown[] = [];
  workRuns.implement = async (request) => {
    sent.push(request);
    const answer = await implement(request);
    if (sent.length === 1) throw new Error("the answer was lost");
    return answer;
  };
  await expect(advance().run(signal)).rejects.toThrow("the answer was lost");
  const limits = { minutes: 60, costMicroUsd: 10_000_000 };
  change(41, (work) => limited(work, limits));
  await rest(process);
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  expect(runReserve.reserves.get(run)).toMatchObject({ version: 2, ...limits });
  expect(workOf(41)).toMatchObject({ start: null, currentRun: { run } });
});

describe("what was found before the slot came is asked again right before the run", () => {
  type Reading = { read: (request: never) => Promise<unknown> };
  const answers: Readonly<Record<string, (reading: Reading) => void>> = {
    "Engineering broke": (reading) =>
      void (reading.read = async () => {
        throw new Error("Engineering broke");
      }),
    "had no answer": (reading) => void (reading.read = () => new Promise(() => {})),
  };
  test.for(Object.entries(answers))(
    "%s: the run does not begin, the slot goes back, and it begins when somebody knows",
    async ([why, spoil]) => {
      const { engineering, advance, clock, workOf, asked, process, rest, open, pass } =
        await prepared();
      const reading = engineering.changeSituation as unknown as Reading;
      const read = reading.read.bind(reading);
      spoil(reading);
      for (let index = 0; index < 2; index += 1) {
        await Promise.all([
          expect(advance().run(signal)).rejects.toThrow(why),
          clock.advance(10_000),
        ]);
      }
      // What the last evaluation found did not change, and it is not enough.
      expect(workOf(41)).toMatchObject({ seeks: "run", registration: "done", currentRun: null });
      await advance().run(signal);
      expect(workOf(41)).toMatchObject({
        start: null,
        failed: { step: "read-change", failures: 1, code: null },
      });
      reading.read = read;
      await process.settle();
      expect([asked("implement"), asked("end")]).toEqual([[], [[41, "ended"]]]);
      await pass();
      await pass();
      await rest(process);
      expect(open()).toEqual([41]);
      expect(workOf(41).failed).toBeNull();
    },
  );

  test.for(["undetermined", "integrated", "inconclusive", "damaged"] as const)(
    "the pull request is %s now: the run does not begin, and the slot is of the next one",
    async (kind) => {
      const { engineering, process, rest, open, asked, unitOf, workOf } = await prepared(42);
      const { kept } = engineering.readinessSituation;
      const found = { ...sampleReadiness(), integration: { kind } } as never;
      kept.set(unitOf(41), kind === "damaged" ? "unreadable" : found);
      await process.start();
      expect([workOf(41).start, asked("implement")]).toEqual([null, []]);
      await process.settle();
      await process.contest();
      await rest(process);
      expect(open()).toEqual([42]);
    },
  );

  test("something is told while they answer: it is asked again, and nothing that came of it is missed", async () => {
    const { engineering, advance, process, unitOf, workOf, open, rest } = await prepared();
    const { changeSituation } = engineering;
    const read = changeSituation.read.bind(changeSituation);
    changeSituation.read = async (request) => {
      changeSituation.read = read;
      const unit = unitOf(41);
      changeSituation.kept.set(unit, sampleChange());
      await process.observedIntegration.integrated({ unit, pullRequest: 7 });
      return await read(request);
    };
    expect(await advance().run(signal)).toEqual({ waitSeconds: 1 });
    expect(workOf(41).currentRun).toBeNull();
    await rest(process);
    expect([open(), workOf(41).start]).toEqual([[], null]);
  });
});

test("without the request that was captured the Work stops, gives its slot back, and does not try again", async () => {
  for (const spoil of [
    (files: Map<string, string>, digest: string) => void files.set(digest, "Something else"),
    (files: Map<string, string>, digest: string) => void files.delete(digest),
  ]) {
    const { process, rest, files, ticketOf, issueOf, open, workOf, pass, calls } =
      await prepared(42);
    spoil(files, ticketOf(issueOf(41))!.open!.request.digest);
    await rest(process);
    expect(workOf(41)).toMatchObject({ requestLostSince: at("10:00:00"), start: null, runs: [] });
    expect(open()).toEqual([42]);
    calls.length = 0;
    for (let index = 0; index < 5; index += 1) {
      await pass();
      await rest(process);
    }
    expect(calls).toEqual([]);
  }
});

describe("Engineering", () => {
  test("refuses the unit five times: each try waits longer, the slot goes back between them, and then the run begins", async () => {
    const { process, rest, engineering, workOf, open, pass, clock, asked, resources } =
      await prepared();
    const definition = `acme/factory-definition@${"1".repeat(40)}`;
    engineering.workUnits.damage(definition);
    const tries: number[] = [];
    await rest(process);
    expect(workOf(41).failed).toMatchObject({ code: "definition-unreadable" });
    for (let cycle = 0; cycle < 40; cycle += 1) {
      if (asked("register").length > tries.length) tries.push(clock.elapsed() / minute);
      // Nobody holds the slot while it waits.
      expect(workOf(41)).toMatchObject({ start: null, slot: null });
      expect(asked("end")).toHaveLength(tries.length);
      if (tries.length === 5) engineering.workUnits.repair(definition);
      if (open().length > 0) break;
      await pass();
      await rest(process);
      if (open().length > 0) break;
    }
    expect(tries).toEqual([0, 1, 3, 7, 15]);
    expect(open()).toEqual([41]);
    expect(clock.elapsed() / minute).toBe(30);
    expect(workOf(41)).toMatchObject({ failed: null, registration: "done" });
    expect(resources.slots.limit).toBe(1);
  });

  test("does not answer twice: the slot goes to the next one, and nobody knows whether it has the unit", async () => {
    const { engineering, clock, advance, workOf, process, rest, open, run, asked, pass, endRun } =
      await prepared(42);
    const register = engineering.workUnits.register.bind(engineering.workUnits);
    engineering.workUnits.register = () => new Promise(() => {});
    expect(advance().series).toBe(urgent);
    for (let index = 0; index < 2; index += 1) {
      await Promise.all([
        expect(advance().run(signal)).rejects.toThrow("had no answer in 10 s"),
        clock.advance(10_000),
      ]);
      expect(workOf(41).start).toMatchObject({ run });
    }
    expect(workOf(41).registration).toBe("asked");
    await advance().run(signal);
    expect(workOf(41)).toMatchObject({
      start: null,
      registration: "asked",
      failed: { step: "register-unit", failures: 1, code: null, retryAt: at("10:01:20") },
    });
    engineering.workUnits.register = register;
    await rest(process);
    expect(open()).toEqual([42]);
    // It asks again for the same unit, and so it does not matter.
    await endRun(42);
    await pass();
    await pass();
    await rest(process);
    expect(open()).toEqual([41]);
    expect(asked("register").filter(([number]) => number === 41)).toEqual([[41, "registered"]]);
  });

  test("breaks after the start was given up: it is nobody's defect any more", async () => {
    const { engineering, advance, change, process, workOf } = await prepared();
    engineering.workUnits.register = async () => {
      change(41, (work) => canceled(work, cause));
      await process.control();
      throw new Error("Engineering broke");
    };
    expect(await advance().run(signal)).toBeUndefined();
    expect(workOf(41).start).toBeNull();
  });
});

describe("Execution", () => {
  test("does not answer: the same request goes out again, for as long as it takes", async () => {
    const { execution, clock, advance, workOf, process, rest, open, run, calls } =
      await prepared(42);
    const { workRuns } = execution;
    const implement = workRuns.implement.bind(workRuns);
    // It does what was asked, and the answer never comes.
    workRuns.implement = async (request) => {
      await implement(request);
      return await new Promise(() => {});
    };
    for (let index = 0; index < 4; index += 1) {
      await Promise.all([
        expect(advance().run(signal)).rejects.toThrow("had no answer in 10 s"),
        clock.advance(10_000),
      ]);
      expect(workOf(41)).toMatchObject({ start: { run }, currentRun: { run } });
    }
    workRuns.implement = implement;
    await rest(process);
    expect([open(), workOf(41).start]).toEqual([[41], null]);
    const requests = calls.filter(({ name }) => name === "implement").map(({ request }) => request);
    expect(requests).toHaveLength(5);
    for (const request of requests) expect(request).toEqual(requests[0]);
  });

  test("does not take the run: it is ended there before the slot goes back, and another one begins later", async () => {
    for (const answer of [
      { kind: "invalid", reason: "one" },
      { kind: "unit-busy", run: "r0" },
    ] as const) {
      const { execution, process, rest, run, workOf, asked, pass, open } = await prepared();
      const { workRuns, runControl } = execution;
      const implement = workRuns.implement.bind(workRuns);
      workRuns.implement = async () => answer;
      await process.start();
      workRuns.implement = implement;
      // Until Execution has the order, nobody asks for the run again, and the slot is not free.
      expect(process.plan(`start/${run}`).due).toEqual([]);
      expect(asked("end")).toEqual([]);
      await rest(process);
      expect(runControl.levels.get(run)).toMatchObject({ level: "ended" });
      expect(asked("implement")).toEqual([[41, "already-ended"]]);
      expect(asked("end")).toEqual([[41, "ended"]]);
      expect(workOf(41)).toMatchObject({
        runs: [],
        currentRun: null,
        failed: { step: "start-run", code: answer.kind, failures: 1 },
      });
      await pass();
      await rest(process);
      expect(open()).toEqual([41]);
    }
  });

  test("knows the run with another content: nobody asks again, and another run begins only after the end of that one", async () => {
    const { execution, rest, process, run, workOf, endRun, open, pass } = await prepared();
    const { workRuns } = execution;
    const implement = workRuns.implement.bind(workRuns);
    workRuns.implement = async () => ({ kind: "conflict" });
    await rest(process);
    workRuns.implement = implement;
    await pass();
    await rest(process);
    expect(open()).toEqual([]);
    expect(process.plan(`start/${run}`).due).toEqual([]);
    expect(workOf(41)).toMatchObject({
      currentRun: { run },
      failed: { step: "start-run", code: "conflict", retryAt: null },
    });
    await endRun(41);
    await rest(process);
    expect(workOf(41)).toMatchObject({ start: null, failed: null });
    expect(open()).toEqual([41]);
  });

  test("says nothing of a run that was over before its start while the Installation stops: it never began, and its slot goes back", async () => {
    const { execution, advance, change, workOf, process, run, asked } = await prepared();
    const { workRuns } = execution;
    workRuns.isStopping = true;
    expect(await advance().run(signal)).toEqual({ waitSeconds: 60 });
    expect(workOf(41)).toMatchObject({ start: { run }, currentRun: { run } });
    change(41, (work) => canceled(work, cause));
    // Execution does not know the order yet: the request could still get there first.
    expect(process.plan(`start/${run}`).due).toEqual([]);
    await process.settle();
    expect(await advance().run(signal)).toBeUndefined();
    await process.settle();
    expect(workOf(41)).toMatchObject({ start: null, currentRun: null, runs: [] });
    expect(asked("end")).toEqual([[41, "ended"]]);
  });
});

test("while the Installation stops nothing begins, and what was owed to Resources is paid", async () => {
  const place = await prepared(42);
  const { operatingCondition, advance, workOf, allocation, asked, create, rest, open, pass } =
    place;
  operatingCondition.isStopping = true;
  expect(await advance().run(signal)).toEqual({ waitSeconds: 60 });
  expect([workOf(41).start, asked("register")]).toMatchObject([{ allocation }, []]);

  // The next start uses the same slot.
  operatingCondition.isStopping = false;
  const next = create();
  await pass(next);
  await rest(next);
  expect([open(), asked("request")]).toEqual([
    [41],
    [
      [41, "granted"],
      [42, "unavailable"],
    ],
  ]);

  // Or gives it back, also during the stop, if the Work does not ask for it any more.
  const other = await prepared(42);
  other.operatingCondition.isStopping = true;
  other.change(41, (work) => canceled(work, cause));
  await other.process.control();
  await other.process.settle();
  expect(other.asked("end")).toEqual([[41, "ended"]]);
  await other.expectOwned();
});

test("the stop may begin while the run is prepared: the request does not go out", async () => {
  const { advance, operatingCondition, during, workOf, asked } = await prepared();
  during.after = async ({ name }) => {
    if (name === "register") operatingCondition.isStopping = true;
  };
  expect(await advance().run(signal)).toEqual({ waitSeconds: 60 });
  expect(workOf(41)).toMatchObject({ registration: "done", currentRun: null });
  expect(asked("implement")).toEqual([]);
});

test.for(["register", "implement"] as const)(
  "who does not answer does not keep the Controller from stopping: %s",
  async (name) => {
    const { engineering, execution, advance, workOf, run } = await prepared();
    const subject = name === "register" ? engineering.workUnits : execution.workRuns;
    Object.assign(subject, { [name]: () => new Promise(() => {}) });
    const stopping = new AbortController();
    const trying = advance().run(stopping.signal);
    await new Promise(setImmediate);
    stopping.abort();
    expect(await trying).toBeUndefined();
    expect(workOf(41).start).toMatchObject({ run });
  },
);

test.for([
  ["before it was asked for", false],
  ["when nobody knows whether Execution has it", true],
] as const)(
  "the label goes away while no Controller runs, %s: the next one does not begin the run before it reads the ticket",
  async ([, isAsked]) => {
    const { create, execution, advance, issueOf, pass, rest, open, asked, run } =
      await prepared(42);
    const { workRuns } = execution;
    const implement = workRuns.implement.bind(workRuns);
    workRuns.implement = async () => {
      throw new Error("the process fell");
    };
    const fall = isAsked ? advance().run(signal) : Promise.reject(new Error("the process fell"));
    await expect(fall).rejects.toThrow("the process fell");
    workRuns.implement = implement;
    issueOf(41).labels = [];
    const next = create();
    for (const object of ["contest", `start/${run}`]) expect(next.plan(object).due).toEqual([]);
    await pass(next);
    await rest(next);
    expect(asked("implement")).toEqual([
      ...(isAsked ? [[41, "already-ended"]] : []),
      [42, "accepted"],
    ]);
    expect(open()).toEqual([42]);
  },
);

test("with a long cadence, a new Controller waits for a whole cycle, and then does not wait again", async () => {
  const { create, pollingCadence, pass, rest, open, endRun, issueOf, run } = await prepared(42);
  pollingCadence.values = { seconds: 300 };
  issueOf(41).labels = [];
  const next = create();
  // It looks each minute, and hears that it is early.
  for (let index = 1; index < 5; index += 1) {
    await pass(next);
    for (const object of ["contest", `start/${run}`]) expect(next.plan(object).due).toEqual([]);
  }
  await pass(next);
  await rest(next);
  expect(open()).toEqual([42]);
  await endRun(42, next);
  await pass(next);
  await rest(next);
  expect(open()).toEqual([42]);
});

describe("an environment in the middle of a run", () => {
  const now = at("10:00:00");
  async function needing() {
    const place = await prepared(42);
    const { process, rest, run, unitOf, execution, allocation } = place;
    await rest(process);
    const head = { unit: unitOf(41), run, at: now };
    await process.runEvents.environmentReleased({ ...head, number: 1, allocation });
    await rest(process);
    execution.runControl.needs.set(run, "need-1");
    await process.runEvents.environmentNeeded({ ...head, number: 2, need: "need-1" });
    await rest(process);
    return place;
  }

  test("waits in the same queue, with its first place, and the run gets the allocation", async () => {
    const { process, rest, workOf, endRun, asked, run, slotsOf, open, calls } = await needing();
    // The slot that it let go of is of the second one.
    expect(new Set(open())).toEqual(new Set([41, 42]));
    expect(workOf(41)).toMatchObject({ seeks: "environment", shown: { code: "queued" } });
    await endRun(42);
    await rest(process);
    expect(asked("provideEnvironment")).toHaveLength(1);
    const [allocation] = slotsOf(41);
    expect(calls).toContainEqual({
      name: "provideEnvironment",
      request: { run, need: "need-1", allocation },
      answer: { kind: "taken" },
    });
    expect(workOf(41)).toMatchObject({
      currentRun: { run },
      runs: [{ need: null }],
      seeks: null,
      shown: { code: "running" },
    });
    expect(slotsOf(41)).toHaveLength(1);
    expect(slotsOf(42)).toEqual([expect.any(String)]);
  });

  test("is not needed any more: the slot goes back, and no other one is offered", async () => {
    const { process, rest, workOf, endRun, asked, execution, run, slotsOf, pass } = await needing();
    execution.runControl.needs.set(run, null);
    await endRun(42);
    await rest(process);
    expect(asked("provideEnvironment").map(([, kind]) => kind)).toEqual(["not-needed"]);
    expect(workOf(41).runs[0]).toMatchObject({ need: null, allocation: null });
    await pass();
    await rest(process);
    expect(asked("provideEnvironment")).toHaveLength(1);
    expect([slotsOf(41), slotsOf(42)]).toMatchObject([[], [expect.any(String)]]);
  });

  test("is offered again in 60 s while the Installation stops, and is urgent, as what goes back to Resources is", async () => {
    const { process, execution, endRun, unitOf, workOf } = await needing();
    await endRun(42);
    const seriesOf = (number: number, receiver: string) =>
      process.plan(`work-debts/${unitOf(number)}/${receiver}`).due[0]!.series;
    expect(seriesOf(42, "resources")).toBe(urgent);
    await process.settle();
    await process.control();
    await process.contest();
    expect(seriesOf(41, "execution")).toBe(urgent);
    execution.runControl.isStopping = true;
    expect(await process.pay(unitOf(41), "execution", signal)).toEqual({ waitSeconds: 60 });
    expect(workOf(41).runs[0]).toMatchObject({ need: "need-1" });
    expect(internalFailure).not.toBe(urgent);
  });
});

describe("a fall", () => {
  const now = at("10:00:00");
  type Step = (place: Queueing, process: Queueing["process"]) => Promise<unknown>;
  const rest: Step = (place, process) => place.rest(process);
  /**
   * The run of 41 begins, and lets go of its slot. The one of 42 gets it, and ends. Then the one of 41, which needs another one, gets it, and concludes,
   * and 42 begins again. Each step may be repeated from its beginning.
   */
  const steps: readonly Step[] = [
    rest,
    async ({ workOf, unitOf, slotsOf }, process) => {
      const { run } = workOf(41).runs[0]!;
      const [allocation = "the one that it let go of"] = slotsOf(41);
      const head = { unit: unitOf(41), run, at: now, number: 1 };
      await process.runEvents.environmentReleased({ ...head, allocation });
    },
    rest,
    async ({ workOf, unitOf, execution }, process) => {
      const { run } = workOf(41).runs[0]!;
      execution.runControl.needs.set(run, "need-1");
      const head = { unit: unitOf(41), run, at: now, number: 2 };
      await process.runEvents.environmentNeeded({ ...head, need: "need-1" });
    },
    rest,
    (place, process) => place.endRun(42, process),
    rest,
    (place, process) => place.endRun(41, process, true),
    rest,
  ];
  const allOf = Number.POSITIVE_INFINITY;

  /** `last`: how many writes and calls there are before the fall. The one that is the last one is done, and its answer is lost. Answers how many falls there were. */
  async function tell(
    place: Queueing,
    last: { readonly writes?: number; readonly calls?: number },
    hasCancellation = false,
  ): Promise<number> {
    const { writes, create, during, issueOf, pass, calls } = place;
    let { process } = place;
    let falls = 0;
    writes.done = 0;
    writes.last = last.writes ?? allOf;
    during.after = async () => {
      if (calls.length === last.calls) writes.last = writes.done;
    };
    for (const step of steps)
      for (;;)
        try {
          await step(place, process);
          break;
        } catch (error) {
          if (!String(error).includes("the process fell")) throw error;
          falls += 1;
          writes.last = allOf;
          during.after = async () => {};
          process = create();
          if (hasCancellation) issueOf(41).labels = [];
          await pass(process);
          if (hasCancellation) return falls;
        }
    return falls;
  }
  const everyOne = (count: number) => Array.from({ length: count }, (_, index) => index + 1);
  const writesOfStory = 39;
  const callsOfStory = 19;
  const afterCalls = everyOne(callsOfStory).map((calls) => ({ calls }));
  const falls = [
    ...everyOne(writesOfStory).map((writes) => ({ writes: writes - 1 })),
    ...afterCalls,
  ];

  test("the story has as many writes and calls as the falls below", async () => {
    const place = await queueing(41, 42);
    expect(await tell(place, {})).toBe(0);
    expect([place.writes.done, place.calls.length]).toEqual([writesOfStory, callsOfStory]);
  });

  test.for(falls)(
    "after %o: each run begins once, and every slot is of somebody, or is over",
    async (last) => {
      const place = await queueing(41, 42);
      const { execution, open, expectOwned, slotsOf, workOf } = place;
      expect(await tell(place, last)).toBe(1);
      // The one of 41, and the two of 42.
      expect(execution.workRuns.runs.size).toBe(3);
      expect([workOf(41).runs.length, workOf(42).runs.length]).toEqual([1, 2]);
      expect(open()).toEqual([42]);
      expect([slotsOf(41).length, slotsOf(42).length]).toEqual([0, 1]);
      await expectOwned();
    },
  );

  test.for(afterCalls)(
    "after %o, and the label goes away before the next start: no run of it begins, and no slot stays",
    async (last) => {
      const place = await queueing(41, 42);
      const { execution, open, expectOwned, slotsOf, rest: settle, create, endRun, pass } = place;
      expect(await tell(place, last, true)).toBe(1);
      const before = new Set(execution.workRuns.runs.keys());
      const process = create();
      await pass(process);
      await settle(process);
      const isOf41 = (run: string) =>
        execution.workRuns.runs.get(run)!.request.unit === place.unitOf(41);
      const begun = [...execution.workRuns.runs.keys()].filter((run) => !before.has(run));
      expect(begun.filter(isOf41)).toEqual([]);
      // One that had begun has the order to end.
      const going = place.workOf(41).currentRun;
      const level = going && execution.runControl.levels.get(going.run)!.level;
      expect([null, "ended"]).toContain(level);
      if (going) await endRun(41, process);
      await settle(process);
      expect(open()).toEqual([42]);
      expect([slotsOf(41), slotsOf(42).length]).toEqual([[], 1]);
      await expectOwned();
    },
  );
});

describe("a run that Execution refused, and that a late request began all the same", () => {
  /** What it publishes goes out before the order to end gets there, and nobody hears of it before its end. Each step may be repeated from its beginning. */
  async function tell(last: number | null) {
    const place = await queueing(41, 42);
    const { execution, engineering, writes, rest, workOf, unitOf, create, pass, open } = place;
    const { workRuns, runSituation } = execution;
    const implement = workRuns.implement.bind(workRuns);
    workRuns.implement = async (request) => {
      if (request.unit !== unitOf(41)) return await implement(request);
      workRuns.implement = implement;
      // The one that was on its way gets there after this answer.
      late = request;
      return { kind: "invalid", reason: "one" };
    };
    let late: Parameters<typeof implement>[0] | undefined;
    const begin = async () => {
      expect(await implement(late!)).toEqual({ kind: "accepted" });
    };
    const publish = async (process: Queueing["process"]) => {
      const native = [{ operation: "publish", answer: "done" }] as const;
      runSituation.kept.set(late!.run, { ...sampleSituation, occurrences: [], stops: [], native });
      engineering.changeSituation.kept.set(unitOf(41), sampleChange());
      engineering.readinessSituation.kept.set(unitOf(41), sampleReadiness());
      await place.endRun(41, process);
    };
    const steps: readonly ((process: Queueing["process"]) => Promise<unknown>)[] = [
      async (process) => {
        await process.contest();
        await process.start();
      },
      begin,
      (process) => rest(process),
      publish,
      (process) => rest(process),
    ];
    writes.done = 0;
    writes.last = last ?? Number.POSITIVE_INFINITY;
    let { process } = place;
    let falls = 0;
    for (const step of steps)
      for (;;)
        try {
          // A fall before it was asked for: it is asked for now.
          if (step !== steps[0] && late === undefined) await steps[0]!(process);
          await step(process);
          break;
        } catch (error) {
          if (!String(error).includes("the process fell")) throw error;
          falls += 1;
          writes.last = Number.POSITIVE_INFINITY;
          process = create();
          await pass(process);
        }
    const { done } = writes;
    for (let index = 0; index < 3; index += 1) {
      await pass(process);
      await rest(process);
    }
    return { ...place, falls, done, late: late!, open: open(), work: workOf(41) };
  }

  const writesOfStory = 21;
  test("the story has as many writes as the falls below", async () => {
    expect((await tell(null)).done).toBe(writesOfStory);
  });

  test.for([null, ...Array.from({ length: writesOfStory }, (_, last) => last)])(
    "after %o writes the Controller falls: what it did counts, and no other run begins for a Work that is done",
    async (last) => {
      const { execution, falls, late, work, open, unitOf, expectOwned } = await tell(last);
      expect(falls).toBe(last === null ? 0 : 1);
      const runs = [...execution.workRuns.runs.values()].map(({ request }) => request);
      expect(runs.filter(({ unit }) => unit === unitOf(41))).toEqual([late]);
      expect(work).toMatchObject({
        status: "active",
        isAttended: true,
        seeks: null,
        start: null,
        silentSince: null,
      });
      // The slot is of the next one.
      expect(open).toEqual([42]);
      await expectOwned();
    },
  );
});
