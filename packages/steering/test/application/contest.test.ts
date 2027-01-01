import { urgent } from "@factory/shared/retry";
import { describe, expect, test } from "vitest";
import { interrupted, resumed } from "../../src/domain/work/work.ts";
import { at, minute } from "./installation.ts";
import { queueing } from "./queueing.ts";

const { signal } = new AbortController();

test("the slots go in the order of the admission, one at a time, and each one that is free goes to the next", async () => {
  const { process, rest, asked, open, endRun, workOf, resources, issueOf, pass } = await queueing(
    41,
    42,
    43,
  );
  resources.slots.limit = 2;
  await rest(process);
  expect(asked("request")).toEqual([
    [41, "granted"],
    [42, "granted"],
    [43, "unavailable"],
  ]);
  expect(open()).toEqual([41, 42]);
  expect(workOf(43)).toMatchObject({ slot: { refusal: "no-slot" }, shown: { code: "queued" } });
  // The first one asks again, and is still the first.
  issueOf(42).isOpen = false;
  await pass();
  await endRun(41);
  await rest(process);
  expect(open()).toEqual([42, 41]);
});

test("a cycle, a hint and another Work in the queue ask again with the same identity, and nothing else does", async () => {
  const { process, rest, calls, workOf, pass, resources } = await queueing(41, 42);
  resources.slots.limit = null;
  await rest(process);
  const requests = () => calls.filter(({ name }) => name === "request");
  expect(requests()).toHaveLength(1);
  expect(workOf(41).slot).toMatchObject({ refusal: "not-configured" });
  const before = workOf(41);
  process.slotMayBeFree();
  await rest(process);
  expect(requests()).toHaveLength(2);
  await pass();
  await rest(process);
  expect(requests()).toHaveLength(3);
  expect(new Set(requests().map(({ request }) => request["id"])).size).toBe(1);
  // The same answer is not another record.
  expect(workOf(41)).toBe(before);
  expect(process.plan("contest").due).toEqual([]);
});

test("with nobody in the queue, nothing is asked for", async () => {
  const { process, rest, calls } = await queueing();
  process.slotMayBeFree();
  await rest(process);
  expect(process.plan("contest").due).toEqual([]);
  expect(calls).toEqual([]);
});

test("the answer to the first one is late: nobody else is asked about, and what it got after it lost the label is of the next one", async () => {
  const { process, rest, asked, during, issueOf, clock, open, workOf, expectOwned } =
    await queueing(41, 43);
  await clock.advance(minute - 1);
  const [arrived, answered] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  during.after = async ({ name }) => {
    if (name !== "request") return;
    arrived.resolve();
    await answered.promise;
  };
  const choosing = process.contest();
  await arrived.promise;
  expect(asked("request")).toEqual([[41, "granted"]]);
  issueOf(41).labels = [];
  await clock.advance(1);
  await process.look();
  await process.control();
  // It is given back, and nobody waits for the answer to do it.
  await process.settle();
  expect(asked("end")).toEqual([[41, "ended"]]);
  expect(asked("request")).toHaveLength(1);
  during.after = async () => {};
  answered.resolve();
  await choosing;
  expect(workOf(41)).toMatchObject({ slot: null, start: null });
  await rest(process);
  expect(open()).toEqual([43]);
  expect(asked("implement")).toEqual([[43, "accepted"]]);
  await expectOwned();
});

test("the label goes away while Resources answers: the slot does not become a run, whoever looks first", async () => {
  const { process, during, issueOf, clock, workOf, asked, rest } = await queueing(41);
  await clock.advance(minute - 1);
  during.after = async ({ name }) => {
    if (name !== "request") return;
    issueOf(41).labels = [];
    await clock.advance(1);
    await process.look();
  };
  await process.contest();
  during.after = async () => {};
  expect(workOf(41)).toMatchObject({ status: "ended", slot: null, start: null });
  await rest(process);
  expect(asked("end")).toEqual([[41, "ended"]]);
});

test("the label went away, and the Work did not take it on yet: it asks for nothing, and the slot is of the next one", async () => {
  const { process, issueOf, pass, asked } = await queueing(41, 42);
  issueOf(41).labels = [];
  await pass();
  await process.contest();
  expect(asked("request")).toEqual([[42, "granted"]]);
});

test("who got a slot without knowing it uses it, and does not hold who came back before it in the queue", async () => {
  const { process, rest, during, kept, unitOf, workOf, asked, open, create, pass } = await queueing(
    41,
    42,
  );
  const change = (step: (work: ReturnType<typeof workOf>) => typeof work) =>
    kept.works.set(unitOf(41), step(workOf(41)));
  change((work) => interrupted(work, at("10:00:00")));
  await process.control();
  during.after = async ({ name }) => {
    if (name === "request") throw new Error("the answer was lost");
  };
  await expect(process.contest()).rejects.toThrow("the answer was lost");
  during.after = async () => {};
  change(resumed);
  const next = create();
  await pass(next);
  await rest(next);
  expect(open()).toEqual([42]);
  expect(asked("request").slice(0, 2)).toEqual([
    [42, "granted"],
    [41, "unavailable"],
  ]);
});

describe("somebody who does not answer", () => {
  test("is a defect after 10 s, and nobody else gets the slot in the meantime", async () => {
    const { process, resources, clock, calls, workOf, rest, open } = await queueing(41, 42);
    const { slots } = resources;
    const request = slots.request.bind(slots);
    slots.request = () => new Promise(() => {});
    const [operation] = process.plan("contest").due;
    expect(operation!.series).toBe(urgent);
    await Promise.all([
      expect(operation!.run(signal)).rejects.toThrow("had no answer in 10 s"),
      clock.advance(10_000),
    ]);
    expect(workOf(42).slot).toBeNull();
    // It is still due.
    expect(process.plan("contest").due).toMatchObject([{ mark: operation!.mark }]);
    slots.request = request;
    await rest(process);
    expect(open()).toEqual([41]);
    expect(calls.filter(({ name }) => name === "read")).toMatchObject([
      { answer: { kind: "unknown" } },
    ]);
  });

  test.for(["read", "request"] as const)(
    "does not keep the Controller from stopping: %s",
    async (name) => {
      const { process, resources, workOf } = await queueing(41);
      if (name === "read") {
        resources.slots.isStopping = true;
        await process.contest();
        process.slotMayBeFree();
      }
      Object.assign(resources.slots, { [name]: () => new Promise(() => {}) });
      const stopping = new AbortController();
      const choosing = process.plan("contest").due[0]!.run(stopping.signal);
      stopping.abort();
      expect(await choosing).toBeUndefined();
      expect(workOf(41).slot).not.toBeNull();
    },
  );
});

test("the machine slept for longer than any cadence: nobody asks for a slot before the tickets are read again", async () => {
  const { process, clock, issueOf, asked } = await queueing(41, 42);
  issueOf(41).labels = [];
  clock.set(at("18:00:00"));
  expect(process.plan("contest").due).toEqual([]);
  await process.look();
  await process.contest();
  expect(asked("request")).toEqual([[42, "granted"]]);
});

test("a reading that the stop cut does not count", async () => {
  const { create, pass } = await queueing(41);
  const next = create();
  next.stopping.abort();
  await pass(next);
  expect(next.plan("contest").due).toEqual([]);
});

test("while the Installation stops, nobody asks for a slot", async () => {
  const { process, operatingCondition, calls } = await queueing(41);
  operatingCondition.isStopping = true;
  expect(await process.plan("contest").due[0]!.run(signal)).toEqual({ waitSeconds: 60 });
  expect(calls).toEqual([]);
  expect(process.plan("contest").due).toHaveLength(1);
});

test("a damaged record, of the Work or of its ticket, holds only its own Work", async () => {
  for (const damagedId of [
    ({ unitOf }: Awaited<ReturnType<typeof queueing>>) => `work/${unitOf(41)}`,
    ({ kept, issueOf, ticketOf }: Awaited<ReturnType<typeof queueing>>) =>
      [...kept.tickets].find(([, ticket]) => ticket === ticketOf(issueOf(41)))![0],
  ]) {
    const place = await queueing(41, 42);
    const { process, kept, asked } = place;
    const id = damagedId(place);
    kept.damaged.add(id);
    await process.contest();
    expect(asked("request")).toEqual([[42, "granted"]]);
  }
});

test("an identity that is over gives place to another one, and the one of somebody else waits for a person", async () => {
  const { process, rest, calls, workOf, resources, unitOf, open } = await queueing(41, 42);
  const { slots } = resources;
  slots.limit = 0;
  await rest(process);
  const { id } = workOf(41).slot!;
  // Nobody here ended it.
  await slots.end({ id, owner: { type: "work", unit: unitOf(41) } });
  slots.limit = 1;
  process.slotMayBeFree();
  await rest(process);
  expect(open()).toEqual([41]);
  expect(calls.filter(({ name }) => name === "request").at(-1)!.request["id"]).not.toBe(id);

  const { process: other, ...place } = await queueing(41, 42);
  const request = place.resources.slots.request.bind(place.resources.slots);
  place.resources.slots.request = async (asked) =>
    asked.owner.unit === place.unitOf(41) ? { kind: "conflict" } : await request(asked);
  await place.rest(other);
  expect(place.workOf(41)).toMatchObject({ slot: null, failed: { step: "slot", retryAt: null } });
  expect(place.open()).toEqual([42]);
});

test("a slot that the Work has, and that nobody here knows, is ended, and then it gets its own", async () => {
  const { process, rest, resources, unitOf, asked, open } = await queueing(41);
  const owner = { type: "work", unit: unitOf(41) } as const;
  await resources.slots.request({ id: "unknown", owner });
  await rest(process);
  expect(asked("request")).toEqual([
    [41, "granted"],
    [41, "owner-active"],
    [41, "granted"],
  ]);
  expect(await resources.slots.read({ id: "unknown" })).toEqual({ kind: "ended" });
  expect(open()).toEqual([41]);
});

test("whose slot before is still ending is skipped, and is the first one again when it ends", async () => {
  const { process, rest, resources, workOf, asked, endRun, open, calls } = await queueing(
    41,
    42,
    43,
  );
  const { slots } = resources;
  slots.limit = 2;
  await rest(process);
  const [allocation] = workOf(41).runs.map((run) => run.allocation!);
  slots.held.add(allocation!);
  await endRun(41);
  await endRun(42);
  calls.length = 0;
  await process.settle();
  await process.control();
  await process.evaluate();
  await process.contest();
  expect(asked("request")).toEqual([
    [41, "owner-ending"],
    [42, "granted"],
  ]);
  expect(workOf(41).slot).toMatchObject({ refusal: "owner-ending" });
  slots.held.clear();
  process.slotMayBeFree();
  await rest(process);
  expect(new Set(open())).toEqual(new Set([41, 42]));
  expect(workOf(43).runs).toEqual([]);
});

test("a step that failed keeps its Work out of the queue until its time, also if the clock goes back", async () => {
  const { process, rest, execution, unitOf, workOf, open, pass, clock, asked, endRun, kept } =
    await queueing(41, 42);
  const { workRuns } = execution;
  const implement = workRuns.implement.bind(workRuns);
  workRuns.implement = async (request) =>
    request.unit === unitOf(41) && workOf(41).failed === null
      ? { kind: "invalid", reason: "one" }
      : await implement(request);
  await rest(process);
  // Enough for each of its runs.
  const unit = unitOf(42);
  const limits = { minutes: 1_000, costMicroUsd: 100_000_000 };
  kept.works.set(unit, { ...workOf(42), limits });
  expect(workOf(41).failed).toMatchObject({ step: "start-run", retryAt: at("10:01:00") });
  expect(open()).toEqual([42]);
  await endRun(42);
  await process.control();
  await process.settle();
  // Before the time of the first one, the slot is of the second one again.
  await clock.advance(minute - 1);
  await rest(process);
  expect(open()).toEqual([42]);
  await endRun(42);
  await clock.advance(1);
  await pass();
  await rest(process);
  expect(open()).toEqual([41]);
  expect(workOf(41).failed).toBeNull();
  expect(asked("request")).not.toContainEqual([41, "conflict"]);

  // The clock went back a day after a failure: the Work does not wait for the day.
  const failed = {
    step: "start-run",
    failures: 1,
    since: "2026-12-27T10:00:00.000Z",
    retryAt: "2026-12-27T10:01:00.000Z",
    code: null,
    reason: null,
  } as const;
  kept.works.set(unit, { ...workOf(42), failed });
  await endRun(41);
  kept.works.set(unitOf(41), { ...workOf(41), isAttended: true });
  await pass();
  await rest(process);
  expect(open()).toEqual([42]);
});
