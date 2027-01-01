import { sampleChange } from "@factory/engineering/api-test/change-situation";
import { sampleReadiness } from "@factory/engineering/api-test/readiness-situation";
import { sampleSituation } from "@factory/execution/api-test/run-situation";
import { urgent } from "@factory/shared/retry";
import { expect, test } from "vitest";
import { isRunDue } from "../../src/domain/work/due.ts";
import { canceled, runAsked, runOver, type Work } from "../../src/domain/work/work.ts";
import { asked, over, spent } from "../runs.ts";
import { at, minute } from "./installation.ts";
import { running } from "./working.ts";

const { signal } = new AbortController();
type Place = Awaited<ReturnType<typeof evaluating>>;
const end = { outcome: "complete", show: [] } as const;

/** The Work of the ticket 41, whose run goes on, and what the others say of it. */
async function evaluating() {
  const place = await running();
  const { engineering, execution, process, unit, kept } = place;
  const { changeSituation, readinessSituation } = engineering;
  const { runSituation } = execution;
  /** Before the answer of each reading, with what it already found. */
  const during = { change: async () => {}, readiness: async () => {}, run: async () => {} };
  const slowly = <Request, Answer>(
    subject: { read(request: Request): Promise<Answer> },
    name: keyof typeof during,
  ) => {
    const read = subject.read.bind(subject);
    subject.read = async (request) => {
      const answer = await read(request);
      await during[name]();
      return answer;
    };
  };
  slowly(changeSituation, "change");
  slowly(readinessSituation, "readiness");
  slowly(runSituation, "run");
  await process.evaluate();
  return {
    ...place,
    during,
    changes: changeSituation.kept,
    readiness: readinessSituation.kept,
    situations: runSituation.kept,
    change: (step: (work: Work) => Work) => kept.works.set(unit, step(kept.works.get(unit)!)),
    /** Its pull request is there. */
    publish: () => {
      changeSituation.kept.set(unit, sampleChange());
      readinessSituation.kept.set(unit, sampleReadiness());
    },
    conclude: () =>
      process.runEndings.concluded({
        unit,
        run: "r1",
        number: 1,
        at: at("10:00:00"),
        end,
        spent,
      }),
  };
}

test("a Work is evaluated once after each cycle, once each time that something is told of it, and when the Controller starts", async () => {
  const { process, create, clock, unit, conclude, change } = await evaluating();
  const evaluatedBy = async (who = process) => [await who.evaluate(), await who.evaluate()];
  expect(await evaluatedBy()).toEqual([[], []]);
  await clock.advance(minute);
  await process.look();
  expect(await evaluatedBy()).toEqual([[`work/${unit}`], []]);
  await conclude();
  expect(await evaluatedBy()).toEqual([[`work/${unit}`], []]);
  // Nobody tells that a run begins, nor that it is over when Execution only answers so.
  for (const step of [
    (work: Work) => runAsked({ ...work, isAttended: false }, asked("r2")),
    (work: Work) => runOver(work, "r2", over),
    (work: Work) => runOver(runAsked(work, asked("r3")), "r3", over),
  ]) {
    change(step);
    expect(await evaluatedBy()).toEqual([[`work/${unit}`], []]);
  }
  expect(await evaluatedBy(create())).toEqual([[`work/${unit}`], []]);
});

test("sixty cycles without a change write nothing in the Work, whatever it waits for", async () => {
  const { process, clock, publish, conclude, situations, work } = await evaluating();
  const sixty = async () => {
    await clock.advance(minute);
    await process.look();
    await process.evaluate();
    const before = work();
    for (let index = 0; index < 60; index += 1) {
      await clock.advance(minute);
      await process.look();
      expect(await process.evaluate()).toHaveLength(1);
      expect(await process.control()).toEqual([]);
    }
    expect(work()).toBe(before);
  };
  situations.set("r1", sampleSituation);
  await sixty();
  expect(work().currentRun!.seen.spent).toEqual(sampleSituation.spent);
  publish();
  await conclude();
  await process.control();
  await sixty();
  expect(work().shown.code).toBe("waits-review");
});

const conclusions = {
  "tells that it concluded": ({ conclude }: Place) => conclude(),
  "only answers that it is over": async ({ change }: Place) =>
    change((work) => runOver(work, "r1", { outcome: "concluded", spent })),
};
test.for(
  Object.entries(conclusions).flatMap(([name, conclude]) =>
    (["change", "readiness", "run"] as const).map((reading) => ({ name, conclude, reading })),
  ),
)(
  "a run publishes, and Execution $name, after the $reading was read: nobody is told that its Work waits for a person",
  async ({ conclude, reading }) => {
    const place = await evaluating();
    const { process, clock, during, publish, situations, work } = place;
    situations.set("r1", sampleSituation);
    await clock.advance(minute);
    await process.look();
    let concluded = work();
    during[reading] = async () => {
      during[reading] = async () => {};
      publish();
      await conclude(place);
      concluded = work();
    };
    // Nothing that was read before it is used.
    expect(await process.evaluate()).toHaveLength(1);
    expect(work()).toBe(concluded);
    expect(await process.evaluate()).toHaveLength(1);
    expect(work()).toMatchObject({ silentSince: null, isAttended: true });
    expect(await process.evaluate()).toEqual([]);
  },
);

test.for(["change", "readiness", "run"] as const)(
  "the label goes away while the %s is read: no other run is due, and Execution hears of the end",
  async (reading) => {
    const { process, clock, during, issue, unit, execution, work } = await evaluating();
    await clock.advance(minute - 1000);
    const event = { unit, run: "r1", number: 1, at: at("10:00:00") };
    await process.runEvents.environmentNeeded({ ...event, need: "need-1" });
    during[reading] = async () => {
      during[reading] = async () => {};
      issue.labels = [];
      await clock.advance(1000);
      await process.look();
    };
    await process.evaluate();
    await process.evaluate();
    // Without anybody else: what it records comes from the ticket as it is, and not as it was.
    expect(work()).toMatchObject({ status: "ending", shown: { code: "canceling" }, seeks: null });
    await process.settle();
    expect(execution.runControl.levels.get("r1")).toEqual({ version: 1, level: "ended" });
  },
);

test("a ticket that changes without a cycle in the meantime counts too", async () => {
  const { process, during, kept, id, ticket, work, create } = await evaluating();
  during.change = async () => {
    const open = { ...ticket().open!, withdrawal: { code: "label-removed", text: "one" } };
    kept.tickets.set(id, { ...ticket(), open });
  };
  await create().evaluate();
  expect(work()).toMatchObject({ status: "ending", seeks: null });
  // From then on, nothing is due, whatever the ticket says.
  await process.runEndings.ended({
    unit: ticket().open!.unit,
    run: "r1",
    number: 1,
    at: at("10:00:00"),
    spent,
    retained: null,
  });
  await process.evaluate();
  expect(isRunDue(work())).toBe(false);
});

test.for(["changes", "readiness", "situations"] as const)(
  "a damaged record, in the %s, decides nothing, and is read again in 60 s",
  async (records) => {
    const place = await evaluating();
    const { process, unit, publish, conclude, work, plan } = { ...place, plan: place.process.plan };
    publish();
    const [key, good] = [records === "situations" ? "r1" : unit, place[records].get(unit)];
    place[records].set(key, "unreadable");
    if (records !== "situations") await conclude();
    await process.runEvents.environmentNeeded({
      unit,
      run: "r1",
      number: 2,
      at: at("10:00:00"),
      need: "need-1",
    });
    const before = work();
    const look = () => plan(`work/${unit}`).due.find(({ name }) => name === "evaluate");
    expect(await look()!.run(signal)).toEqual({ waitSeconds: 60 });
    expect(work()).toEqual({ ...before, seeks: null, unreadSince: at("10:00:00") });
    const marked = work();
    expect(await look()!.run(signal)).toEqual({ waitSeconds: 60 });
    expect(work()).toBe(marked);

    if (good) place[records].set(key, good as never);
    else place[records].delete(key);
    expect(await look()!.run(signal)).toBeUndefined();
    expect(work()).toMatchObject({ unreadSince: null, silentSince: null });
    expect(look()).toBeUndefined();
  },
);

test("a run that published, and was over before anybody looked, is not begun again", async () => {
  const { process, situations, publish, unit, work, execution } = await evaluating();
  publish();
  const native = [{ operation: "publish", answer: "done" }] as const;
  situations.set("r1", { ...sampleSituation, state: "ended", stops: [], native });
  await process.runEndings.ended({
    unit,
    run: "r1",
    number: 1,
    at: at("10:00:00"),
    spent,
    retained: null,
  });
  await process.evaluate();
  expect(work()).toMatchObject({ isAttended: true, seeks: null, silentSince: null });
  // From then on, nobody asks about it any more.
  execution.runSituation.read = () => Promise.reject(new Error("somebody asked"));
  await process.runEndings.ended({
    unit,
    run: "r1",
    number: 1,
    at: at("10:00:00"),
    spent,
    retained: null,
  });
  expect(await process.evaluate()).toHaveLength(1);
});

test("while the Installation stops nothing is evaluated, and what comes in the meantime is not lost", async () => {
  const { process, operatingCondition, conclude, unit, work } = await evaluating();
  operatingCondition.isStopping = true;
  await conclude();
  const look = () => process.plan(`work/${unit}`).due.find(({ name }) => name === "evaluate");
  expect(await look()!.run(signal)).toEqual({ waitSeconds: 60 });
  expect(work().silentSince).toBeNull();
  operatingCondition.isStopping = false;
  await look()!.run(signal);
  expect(work().silentSince).toBe(at("10:00:00"));
});

test("who does not answer is a defect in 10 s, and does not keep the Controller from stopping", async () => {
  const { process, engineering, unit, clock, conclude, work } = await evaluating();
  engineering.changeSituation.read = () => new Promise(() => {});
  await conclude();
  const before = work();
  const [operation] = process.plan(`work/${unit}`).due.filter(({ name }) => name === "evaluate");
  const failed = operation!.run(signal).catch((error: Error) => error.message);
  // It asks the Installation first.
  await clock.advance(0);
  await clock.advance(10_000);
  expect(await failed).toBe(`the situation of the Work ${unit} had no answer in 10 s`);
  const stopping = new AbortController();
  const stopped = operation!.run(stopping.signal);
  stopping.abort();
  expect(await stopped).toBeUndefined();
  expect(work()).toBe(before);
});

test("what makes a Work stop comes before its evaluation, which is tried again every minute when it breaks", async () => {
  const { process, clock, issue, unit } = await evaluating();
  issue.labels = [];
  await clock.advance(minute);
  await process.look();
  expect(process.plan(`work/${unit}`).due).toMatchObject([
    { name: "control" },
    { name: "evaluate", series: urgent },
  ]);
});

test("a Work that ended is not evaluated", async () => {
  const { process, change } = await evaluating();
  change((work) => ({
    ...canceled(work, { code: "one", text: "one" }),
    status: "ended",
    currentRun: null,
  }));
  expect(await process.evaluate()).toEqual([]);
});
