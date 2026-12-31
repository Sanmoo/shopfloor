import { describe, expect, test } from "vitest";
import type { AgentStep } from "../../src/domain/process.ts";
import type { Judgement, Run } from "../../src/domain/run.ts";
import { stopForDefect } from "../../src/domain/stops.ts";
import { invocation, occurrence, resultWith, sandbox } from "../invocation.ts";
import { stopFor } from "../stops.ts";
import { flush } from "./ceasing.ts";
import { definition, type Place, preparing, start } from "./preparing.ts";

const moment = { now: start, newId: () => "p1" };
const turns = [{ from: start, to: start, markedAt: start }];
const over = invocation({
  turns,
  end: { at: start, cause: "level" },
  goneAt: start,
  endedAt: start,
  commands: "stopped",
});
const interrupted = { version: 1, level: "interrupted" } as const;
const event = { kind: "environment-released", at: start, allocation: "a1" };
const left = {
  allocation: null,
  sandbox: null,
  owed: expect.arrayContaining([expect.objectContaining(event)]) as object[],
};

/** An agent changed a file of the sandbox, and it is over. */
async function worked(change: Partial<Run> = {}) {
  const place = preparing({
    sandbox: sandbox(),
    occurrences: [occurrence()],
    invocations: [over],
    ...change,
  });
  await place.startUnit();
  const activity = { unit: "u1", run: "r1", position: "0", attempt: 2 };
  await place.engineering.prepare({ ...activity, sandbox: "sb1", mayModify: true });
  place.engineering.sandboxes.get("sb1")!.set("/workspace/checkout/a.ts", "of the agent");
  const asked: Parameters<typeof place.engineering.preserve>[0][] = [];
  place.witness.preserves = (request) => void asked.push(request);
  return { ...place, asked };
}
type Controller = ReturnType<Place["controller"]>;
const planOf = ({ leave }: Controller) => leave.plan("run/r1").due[0];
/** What is due, once, as the loop does it. */
const tend = async (controller: Controller, signal = new AbortController().signal) =>
  await planOf(controller)?.run(signal);

test("the work is saved, then nobody uses the sandbox, and only then the slot goes", async () => {
  const place = await worked({ level: interrupted });
  const controller = place.controller();
  expect(controller.leave.objects()).toEqual(["run/r1"]);
  expect(await tend(controller)).toBeUndefined();
  expect(place.calls).toEqual(["preserve 1 final", "release"]);
  expect(place.asked).toEqual([
    {
      unit: "u1",
      run: "r1",
      position: "0",
      attempt: 2,
      sandbox: "sb1",
      mayModify: true,
      cessation: 1,
      final: true,
      nothingRan: false,
    },
  ]);
  expect(place.engineering.isAtRisk("sb1")).toBe(false);
  expect(place.sandboxes.released).toEqual(new Set(["sb1"]));
  expect(place.run()).toMatchObject(left);
  expect(controller.leave.objects()).toEqual([]);
});

test("the sandbox goes on: only what is in a commit is saved, and the next agent waits for it", async () => {
  const place = await worked();
  const controller = place.controller();
  expect(controller.objects()).toEqual([]);
  await tend(controller);
  expect(place.asked).toMatchObject([{ cessation: 1, final: false, nothingRan: false }]);
  expect(place.run()).toMatchObject({ allocation: "a1", sandbox: { resource: "sb1" } });
  expect(controller.objects()).toEqual(["run/r1/0"]);
  expect(controller.leave.objects()).toEqual([]);
});

test.each<[string, Partial<Run>, boolean]>([
  [
    "Engineering accepted what the last turn left",
    { sandbox: sandbox({ inspectedTurns: 1 }) },
    true,
  ],
  ["nobody worked there", { invocations: [] }, true],
  [
    "only the commits were saved after the last turn",
    { sandbox: sandbox({ savedTurns: 1 }) },
    false,
  ],
])("%s: whether something ran since then", async (_name, change, nothingRan) => {
  const place = await worked({ level: interrupted, ...change });
  await tend(place.controller());
  expect(place.asked).toMatchObject([{ nothingRan }]);
});

test("in the name of the attempt that used it last, also when it could not begin", async () => {
  const closed = occurrence({ attempt: 2, isAttemptOpen: false });
  const place = await worked({ occurrences: [closed], sandbox: sandbox({ savedTurns: 1 }) });
  const controller = place.controller();
  place.during.set("prepare 3 sb1", () => place.set({ level: interrupted }));
  await controller.look();
  await tend(controller);
  expect(place.asked).toMatchObject([{ attempt: 3, final: true }]);
});

test("in the name of the next activity, as soon as it asks for the code in the same sandbox", async () => {
  const { standard } = definition.processes;
  const [build, ...rest] = standard!.entries.implement;
  const review = { ...(build as AgentStep), name: "review", modifiesChange: false };
  const place = await worked({
    sandbox: sandbox({ inspectedTurns: 1, savedTurns: 1 }),
    occurrences: [
      occurrence({ isAttemptOpen: false, result: resultWith(true) }),
      occurrence({ position: "1", step: "review" }),
    ],
  });
  const version = `acme/factory-definition@${"3".repeat(40)}` as const;
  place.set({ request: { ...place.run().request, definition: version } });
  const entries = { implement: [build!, review, ...rest] };
  const processes = { standard: { ...standard!, entries } };
  place.definitionContent.keep({ ...definition, version, processes });
  const controller = place.controller();
  place.during.set("prepare 2 sb1", () => place.set({ level: interrupted }));
  await controller.plan("run/r1/1").due[0]!.run(new AbortController().signal);
  await tend(controller);
  expect(place.asked).toMatchObject([{ position: "1", attempt: 2, mayModify: false }]);
});

describe("only the slot is in hand", () => {
  test.each<[string, Partial<Run>]>([
    ["no sandbox was asked for", { sandbox: null }],
    ["it was asked for, and did not open yet", { sandbox: sandbox({ resource: null }) }],
  ])("%s: nobody is asked anything", async (_name, change) => {
    const place = preparing({ level: interrupted, ...change });
    await tend(place.controller());
    expect(place.calls).toEqual([]);
    expect(place.run()).toMatchObject(left);
  });

  test("it opens after an order to stop: it is left too", async () => {
    const place = preparing();
    const controller = place.controller();
    const opened = Promise.withResolvers<{ kind: "ready"; resource: string }>();
    place.sandboxes.answers.set("id-1", opened.promise);
    const working = controller.look();
    while (!place.calls.includes("sandbox id-1")) await flush();
    place.set({ level: interrupted });
    // Who asked for it is still waiting for the answer.
    expect(planOf(controller)).toBeUndefined();
    opened.resolve({ kind: "ready", resource: "sb7" });
    expect(await working).toBe(60);
    expect(place.run().sandbox).toMatchObject({ resource: "sb7" });
    await tend(controller);
    expect(place.sandboxes.released).toEqual(new Set(["sb7"]));
    expect(place.run()).toMatchObject(left);
  });
});

describe("two operations begin in the same look of the loop", () => {
  test("the work was first: the environment waits for it", async () => {
    const place = await worked({ sandbox: sandbox({ savedTurns: 1 }) });
    const controller = place.controller();
    const working = controller.look();
    place.set({ level: interrupted });
    expect(controller.leave.objects()).toEqual([]);
    await working;
    expect(controller.leave.objects()).toEqual(["run/r1"]);
  });

  test("who judges was first, and the team interrupts it: the environment waits for the answer", async () => {
    const delivery = { number: 1, output: {}, judgement: null };
    const place = await worked({ occurrences: [occurrence({ delivery })] });
    const controller = place.controller();
    const during: (readonly string[])[] = [];
    place.during.set("inspect 1", () => {
      place.set({ level: interrupted });
      during.push(controller.leave.objects());
    });
    await controller.accept.plan("run/r1/0").due[0]!.run(new AbortController().signal);
    expect(during).toEqual([[]]);
    expect(controller.leave.objects()).toEqual(["run/r1"]);
  });

  test("the environment was first: the work did not begin, and nothing is over", async () => {
    const stopped = stopForDefect(
      preparing().run(),
      "0",
      { operation: "run-activity", times: 6 },
      moment,
    );
    const place = await worked({ sandbox: sandbox({ savedTurns: 1 }), stops: stopped.stops });
    const controller = place.controller();
    // The start of the Controller tries it once.
    const [work, leave] = [controller.plan("run/r1/0").due[0]!, planOf(controller)!];
    const { signal } = new AbortController();
    const leaving = leave.run(signal);
    expect(await work.run(signal)).toEqual({ waitSeconds: 1 });
    await leaving;
    expect(place.calls).toEqual(["preserve 1 final", "release"]);
    expect(place.run()).toMatchObject({ ...left, stops: stopped.stops });
  });

  test("the work was planned later, and began before", async () => {
    const stopped = stopForDefect(
      preparing().run(),
      "0",
      { operation: "run-activity", times: 6 },
      moment,
    );
    const place = await worked({ sandbox: sandbox({ savedTurns: 1 }), stops: stopped.stops });
    const controller = place.controller();
    const leave = planOf(controller)!;
    const working = controller.look();
    expect(await leave.run(new AbortController().signal)).toEqual({ waitSeconds: 1 });
    expect(place.calls.filter((call) => /preserve|release/.test(call))).toEqual([]);
    await working;
  });
});

test("the start tries once what stopped for a defect: its slot is not given back while it waits for a sandbox", async () => {
  const place = preparing({ allocation: null });
  place.set(stopForDefect(place.run(), "0", { operation: "run-activity", times: 6 }, moment));
  const controller = place.controller();
  expect(await controller.look()).toBe(60);
  const { need } = place.run();
  await controller.provideEnvironment({ run: "r1", need: need!, allocation: "a2" });
  expect(controller.leave.objects()).toEqual([]);
  // It breaks once more: nothing else is tried until somebody asks.
  place.authorization.check = async () => {
    throw new Error("broken");
  };
  await expect(controller.look()).rejects.toThrow("broken");
  await tend(controller);
  expect(place.run()).toMatchObject({ allocation: null, stops: [{ stop: "p1" }] });
});

describe("Engineering does not say that the work is safe", () => {
  test("the run stops, and the sandbox stays, whatever else is asked", async () => {
    const place = await worked({ level: interrupted });
    place.engineering.silent.add("sb1");
    const controller = place.controller();
    await tend(controller);
    place.set({ level: { version: 2, level: "free" } });
    expect(controller.leave.objects()).toEqual([]);
    expect(controller.objects()).toEqual([]);
    expect(place.run()).toMatchObject({
      allocation: "a1",
      sandbox: { resource: "sb1" },
      stops: [
        {
          position: "0",
          causes: [{ code: "not-preserved", details: { risk: { episode: "episode of sb1" } } }],
        },
      ],
    });
    // It answers again, and the team asks: with another number.
    place.engineering.silent.clear();
    const { stop } = place.run().stops[0]!;
    await controller.stopActs.checkAgain({ run: "r1", stop, act: "act-1" });
    await tend(controller);
    expect(place.asked.map(({ cessation }) => cessation)).toEqual([1, 2]);
    expect(place.run()).toMatchObject({ ...left, stops: [], resolvedStops: [stop] });
  });

  test("the requester ended the run: nobody uses the sandbox, and its slot stays with who may still save the work", async () => {
    const place = await worked({ level: { version: 1, level: "ended" } });
    place.engineering.silent.add("sb1");
    await tend(place.controller());
    expect(place.sandboxes.released).toEqual(new Set(["sb1"]));
    expect(place.run()).toMatchObject({
      allocation: null,
      sandbox: null,
      owed: [],
      stops: [],
      retained: {
        allocation: "a1",
        episode: "episode of sb1",
        cause: { code: "sandbox-silent" },
      },
    });
  });

  test("the sandbox is gone while Engineering still answers what it saw before: it is asked again, and nobody waits for the team", async () => {
    const place = await worked({ level: interrupted });
    const { engineering, situation, course } = place;
    engineering.silent.add("sb1");
    const controller = place.controller();
    course.reached = async (_point, moment) => {
      if (moment === "asked" || engineering.gone.has("sb1")) return;
      engineering.gone.add("sb1");
      situation.situations.set("sb1", { kind: "ceased" });
      await controller.resourceChanges.changed({ owner: { type: "work", unit: "u1" } });
    };
    const before = planOf(controller)!.mark;
    await tend(controller);
    expect(place.run()).toMatchObject({ allocation: "a1", stops: [] });
    expect(place.calls).toEqual(["preserve 1 final"]);
    // The loop takes the same mark for something that did not go on.
    expect(planOf(controller)!.mark).not.toBe(before);
    await tend(controller);
    expect(place.calls).toEqual(["preserve 1 final", "preserve 2 final", "release"]);
    expect(place.run()).toMatchObject({ ...left, stops: [] });
  });

  test("the team gives it up while Engineering still answers: what comes later does not count", async () => {
    const place = await worked({ level: interrupted });
    place.engineering.silent.add("sb1");
    const controller = place.controller();
    await tend(controller);
    const { stop } = place.run().stops[0]!;
    await controller.stopActs.checkAgain({ run: "r1", stop, act: "act-1" });
    place.during.set("preserve 2 final", async () => {
      const on = { run: "r1", stop, act: "act-2" };
      const answer = await controller.stopActs.continueFromSafePoint(on);
      expect(answer).toEqual({ kind: "done", remaining: [] });
    });
    await tend(controller);
    expect(place.run()).toMatchObject({ ...left, stops: [], retained: null });
  });

  test("a delivery that could not be judged stops it, and the team gives it up: Engineering is not asked again", async () => {
    const judgement: Judgement = { kind: "not-preserved" };
    const delivery = { number: 1, output: {}, judgement };
    const place = await worked({ occurrences: [occurrence({ delivery })] });
    place.set(stopFor(place.run(), ["not-preserved"], moment));
    place.condition.isStopping = true;
    const controller = place.controller();
    expect(controller.leave.objects()).toEqual([]);
    await controller.stopActs.continueFromSafePoint({ run: "r1", stop: "p1", act: "act-1" });
    await tend(controller);
    expect(place.calls).toEqual(["release"]);
    expect(place.run()).toMatchObject({
      ...left,
      occurrences: [{ isAttemptOpen: true, delivery: { judgement: { kind: "discarded" } } }],
    });
  });
});

describe("the sandbox answers again, and the team did not come yet", () => {
  /** What is due, as the loop does it, until nothing is. */
  async function settle({ accept, leave }: Controller) {
    const dueNow = () => accept.plan("run/r1/0").due[0] ?? leave.plan("run/r1").due[0];
    // A question that is due again and again would never let the test end.
    for (let due = dueNow(), times = 0; due && times < 9; due = dueNow(), times++)
      await due.run(new AbortController().signal);
  }
  /** Resources says that it is alive. */
  const tell = ({ resourceChanges }: Controller) =>
    resourceChanges.changed({ owner: { type: "work", unit: "u1" } });
  const questionsIn = ({ calls }: Place) => calls.filter((call) => /preserve|inspect/.test(call));

  /** Engineering could not reach the sandbox, and the run stopped. The team interrupted it before, or does it now. */
  async function atRisk(change: Partial<Run>) {
    const place = await worked(change);
    place.engineering.silent.add("sb1");
    await settle(place.controller());
    place.set({ level: interrupted });
    const { stop } = place.run().stops[0]!;
    place.calls.length = 0;
    return { ...place, stop };
  }
  const delivery = { number: 1, output: {}, judgement: null };

  describe.each<[string, Partial<Run>, string]>([
    ["it was being left", { level: interrupted }, "preserve 2 final"],
    ["it was going on", {}, "preserve 2"],
    [
      "a delivery could not be judged",
      { occurrences: [occurrence({ delivery })], sandbox: sandbox({ savedTurns: 1 }) },
      "inspect 2",
    ],
  ])("%s", (_name, change, question) => {
    test("it is asked once more: the work is safe, and the slot goes", async () => {
      const place = await atRisk(change);
      place.engineering.silent.clear();
      const controller = place.controller();
      // Who tells does not wait for Engineering.
      expect(await tell(controller)).toEqual({ kind: "noted" });
      expect(questionsIn(place)).toEqual([]);
      await settle(controller);
      expect(questionsIn(place)[0]).toBe(question);
      expect(questionsIn(place).filter((call) => call === question)).toHaveLength(1);
      expect(place.engineering.isAtRisk("sb1")).toBe(false);
      expect(place.run()).toMatchObject({ ...left, stops: [], resolvedStops: [place.stop] });
    });

    test("it is at risk again: the same stop says why, and from then on only the team asks", async () => {
      const place = await atRisk(change);
      const controller = place.controller();
      place.engineering.points.set("u1", "c9");
      for (let times = 0; times < 11; times++) {
        await tell(controller);
        await settle(controller);
      }
      expect(questionsIn(place)).toEqual([question]);
      const { stop } = place;
      const details = { risk: { safePoint: "c9" } };
      const { stops, owed } = place.run();
      expect(stops).toMatchObject([{ stop, causes: [{ code: "not-preserved", details }] }]);
      const opened = { kind: "stop-opened", stop: { stop } };
      expect(owed).toMatchObject([opened, opened]);
      await controller.stopActs.checkAgain({ run: "r1", stop, act: "act-1" });
      await settle(controller);
      expect(questionsIn(place)).toHaveLength(2);
    });

    test("a fall before it is recorded, and one before the answer: one question", async () => {
      for (const last of [0, 1]) {
        const place = await atRisk(change);
        const writes = { done: 0, last };
        await tell(place.controller(writes)).catch(() => undefined);
        expect(writes.done).toBe(last);
        const controller = place.controller();
        await tell(controller);
        await settle(controller);
        await tell(controller);
        await settle(controller);
        expect(questionsIn(place)).toEqual([question]);
      }
    });
  });

  test("the question of the team is under way: nothing else is asked, and it may still be asked later", async () => {
    const place = await atRisk({ level: interrupted });
    const controller = place.controller();
    await controller.stopActs.checkAgain({ run: "r1", stop: place.stop, act: "act-1" });
    place.during.set("preserve 2 final", () => tell(controller).then(() => undefined));
    await settle(controller);
    expect(questionsIn(place)).toEqual(["preserve 2 final"]);
    await tell(controller);
    await settle(controller);
    expect(questionsIn(place)).toEqual(["preserve 2 final", "preserve 3 final"]);
  });

  test("it is gone again when the notice is heard: nothing is asked, and the next notice asks", async () => {
    const place = await atRisk({ level: interrupted });
    const controller = place.controller();
    for (const [kind, questions] of [
      ["verifying", []],
      ["alive", ["preserve 2 final"]],
    ] as const) {
      place.situation.situations.set("sb1", { kind });
      await tell(controller);
      await settle(controller);
      expect(questionsIn(place)).toEqual(questions);
    }
  });

  test("the team gives it up meanwhile: the sandbox is left, and what comes later does not count", async () => {
    const place = await atRisk({ level: interrupted });
    const controller = place.controller();
    place.during.set("preserve 2 final", async () => {
      const on = { run: "r1", stop: place.stop, act: "act-1" };
      const answer = await controller.stopActs.continueFromSafePoint(on);
      expect(answer).toEqual({ kind: "done", remaining: [] });
    });
    await tell(controller);
    await settle(controller);
    expect(questionsIn(place)).toEqual(["preserve 2 final"]);
    expect(place.run()).toMatchObject({ ...left, stops: [], retained: null });
  });

  test.each([
    ["suspended", { level: { version: 2, level: "suspended" } }, false],
    ["with the Installation stopping", { level: { version: 2, level: "free" } }, true],
  ] as const)("%s: it is saved all the same", async (_name, change, isStopping) => {
    const place = await atRisk({ level: interrupted });
    place.set(change);
    place.condition.isStopping = isStopping;
    place.engineering.silent.clear();
    const controller = place.controller();
    await controller.installationChanges.changed();
    await tell(controller);
    await settle(controller);
    expect(place.run()).toMatchObject({ ...left, stops: [] });
  });
});

describe("the loop gives it up", () => {
  const failure = { object: "run/r1", operation: "leave", times: 6 };
  test("nobody knows whether the work is safe: it stays, and only asking again goes on", async () => {
    const place = await worked({ level: interrupted });
    const controller = place.controller();
    place.during.set("preserve 1 final", () => {
      throw new Error("broken");
    });
    await expect(tend(controller)).rejects.toThrow("broken");
    place.kept.failed.set("run/r1 leave", { times: 6, isTold: true });
    await controller.giveUp({ ...failure, object: "run/r2" });
    expect(place.run().stops).toEqual([]);
    await controller.giveUp(failure);
    const cause = { code: "preservation-failed" };
    expect(place.run()).toMatchObject({
      sandbox: { resource: "sb1" },
      stops: [
        { causes: [{ fact: cause, acts: ["checkAgain"], details: { risk: { episode: null } } }] },
      ],
    });
    expect(controller.leave.objects()).toEqual([]);
    // Another series begins with it.
    expect(place.kept.failed.size).toBe(0);
  });

  test("the work is safe: it goes on until nobody uses the sandbox", async () => {
    const place = await worked({ level: interrupted });
    const controller = place.controller();
    place.during.set("release", () => {
      throw new Error("broken");
    });
    await expect(tend(controller)).rejects.toThrow("broken");
    await controller.giveUp(failure);
    expect(place.run().stops).toEqual([]);
    place.during.clear();
    await tend(controller);
    expect(place.calls).toEqual(["preserve 1 final", "release", "release"]);
    expect(place.run()).toMatchObject(left);
  });
});

test("the Controller stops while Engineering answers: the next one asks the same question", async () => {
  const place = await worked({ level: interrupted });
  const stopping = new AbortController();
  const answered = Promise.withResolvers<void>();
  place.during.set("preserve 1 final", () => {
    stopping.abort();
    return answered.promise;
  });
  expect(await tend(place.controller(), stopping.signal)).toBeUndefined();
  expect(place.run()).toMatchObject({ allocation: "a1", sandbox: { resource: "sb1" } });
  answered.resolve();
  place.during.clear();
  await tend(place.controller());
  expect(place.asked.map(({ cessation }) => cessation)).toEqual([1, 1]);
  expect(place.run()).toMatchObject(left);
});

test("a damaged record holds only its own run", async () => {
  const place = await worked({ level: interrupted });
  place.kept.damaged.add("r1");
  const { leave } = place.controller();
  expect(leave.objects()).toEqual([]);
});
