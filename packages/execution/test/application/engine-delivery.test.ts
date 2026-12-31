import { describe, expect, test } from "vitest";
import type { Move } from "../doubles/agent-script.ts";
import { occurrence, sandbox } from "../invocation.ts";
import type { Judgement } from "../../src/domain/run.ts";
import { conducting, type Conducted, right } from "./conducting.ts";
import { start } from "./preparing.ts";
import { says } from "./starting.ts";

type Turn = { readonly engine: Conducted; readonly place: string; readonly told: string };
/** What the agent does in each turn. `place`: its sandbox. `told`: why the last result came back. */
type Course = (turn: Turn) => readonly Move[];

const act = (happen: () => unknown): Move => ({ act: async () => void happen() });
const deliver: Move = { deliver: right };
const commits = ({ engine: { engineering }, place }: Turn): Move =>
  act(() => engineering.commitIn(place, { "a.ts": "of the agent" }));

/** It leaves a file out of the commit; then the form of the result is wrong; then all of it is right. */
const corrected: Course = (turn) => {
  const { engineering } = turn.engine;
  if (turn.told.includes("not committed"))
    return [says, commits(turn), { deliver: { alerts: [] } }];
  if (turn.told !== "") return [says, deliver];
  const file = "/workspace/checkout/a.ts";
  return [act(() => engineering.sandboxes.get(turn.place)!.set(file, "of the agent")), deliver];
};
/** The first attempt breaks the history, and the next one does it well. */
const refused: Course = (turn) => {
  const { engineering, occurrence: now } = turn.engine;
  if (now().attempt > 1) return [commits(turn), deliver];
  return [act(() => engineering.commitIn(turn.place, { "a.ts": "of the agent" }, true)), deliver];
};

/** The sandbox is ready, and nobody worked in it yet. */
async function beginning(course: Course): Promise<Conducted> {
  const engine: Conducted = conducting(
    ({ message }) => {
      const told = message.kind === "correct" ? message.text : message.context.returned;
      return course({ engine, place: engine.run().sandbox!.resource!, told: told ?? "" });
    },
    { sandbox: sandbox(), occurrences: [occurrence({ attempt: 1, queue: null })] },
  );
  await engine.startUnit();
  return engine;
}

const isDone = ({ occurrence: now, orders, isOver }: Conducted) =>
  now().result !== null || (orders.has("ended") && isOver());

/** Until the result, with what nobody does yet: a sandbox that is over is left, and the team lets another attempt begin. */
async function follow(engine: Conducted): Promise<Conducted> {
  const { until, run, isOver, leaveSandbox, set } = engine;
  const isStopped = () =>
    isOver() && (run().stops.length > 0 || run().sandbox?.isLost || run().sandbox?.hasRefused);
  while (!isDone(engine)) {
    await until(() => isDone(engine) || isStopped() === true);
    if (isDone(engine)) break;
    await leaveSandbox();
    set({ stops: [] });
    engine.bell.wake();
  }
  return engine;
}

const lost = expect.objectContaining({ code: "failed" }) as object;
const courses = {
  "a delivery corrected, and out of the contract": corrected,
  "code refused": refused,
};

test("a delivery corrected, and out of the contract: the same agent, in three turns", async () => {
  const engine = await follow(await beginning(corrected));
  expect([...engine.problems(), ...engine.failures]).toEqual([]);
  expect(engine.calls.filter((call) => call.startsWith("inspect"))).toEqual([
    "inspect 1",
    "inspect 2",
    "inspect 3",
  ]);
  const closed = { to: expect.any(String) as string };
  expect(engine.run()).toMatchObject({
    invocations: [{ end: { cause: "delivered" }, turns: [closed, closed, closed] }],
    decisions: [{ position: "1", case: "otherwise" }],
    occurrences: [
      { attempt: 1, resends: 1, result: { output: right, version: "c2" } },
      { step: "publish", result: null },
    ],
  });
});

test("code refused: no other agent begins there, and the next attempt starts from what was good", async () => {
  const engine = await beginning(refused);
  await engine.until(() => engine.run().stops.length > 0);
  expect(engine.run()).toMatchObject({
    sandbox: { hasRefused: true },
    occurrences: [{ attempt: 1, isAttemptOpen: false, result: null }],
    stops: [{ causes: [lost] }],
  });
  await engine.pass(300);
  expect(engine.run().invocations).toHaveLength(1);
  await follow(engine);
  expect([...engine.problems(), ...engine.failures]).toEqual([]);
  expect(engine.occurrence()).toMatchObject({ attempt: 2, result: { version: "c3" } });
  expect(engine.occurrence().code!.checkouts).toMatchObject([{ commit: "c1" }]);
});

type Act = (engine: Conducted) => Promise<void>;
const nothing: Act = async () => undefined;
/** Each event, and what takes it back. */
const events: Readonly<Record<string, readonly [Act, Act]>> = {
  "the team interrupts": [({ interrupt }) => interrupt(), ({ free }) => free()],
  "the team suspends it": [({ suspend }) => suspend(), ({ free }) => free()],
  "the requester ends it": [({ end }) => end(), nothing],
  "the Installation stops": [
    ({ stopInstallation }) => stopInstallation(),
    ({ startInstallation }) => startInstallation(),
  ],
  "no time is left": [({ endTime }) => endTime(), ({ giveTime }) => giveTime()],
  "the sandbox is gone": [({ loseSandbox }) => loseSandbox(), nothing],
  "Engineering cannot look": [({ silence }) => silence(), ({ answerAgain }) => answerAgain()],
  "the Controller falls, and the agent takes long to die": [
    async ({ machine, fallAfter, writes }) => {
      for (const process of machine.processes.values()) process.isDeaf = true;
      fallAfter(writes());
    },
    nothing,
  ],
};

/**
 * What only this file proves: from the first turn on, until the end, or until the code is in the sandbox of the next attempt. To prepare
 * a first agent and to start it is of the other file. `writes`: how many there were at the beginning of it and at the end.
 */
async function ownOf(course: Course) {
  const engine = await beginning(course);
  const writes: number[] = [];
  engine.course.reached = async (_point, moment) => {
    if (moment === "asked") writes.push(engine.writes());
  };
  const { points } = await follow(engine);
  const first = points.indexOf("turn");
  const next = points.findIndex((name) => name.startsWith("prepare 2 ")) + 1 || points.length;
  return {
    points: points.map((name, index) => ({ name, point: index + 1 })).slice(first, next),
    writes: { first: writes[first]!, last: writes[next] ?? engine.writes() },
  };
}

describe.each(Object.entries(courses))("%s", (_course, course) => {
  test.each(
    Object.entries(events).flatMap(([name, event]) =>
      (["asked", "answered"] as const).map((moment) => ({ name, moment, event })),
    ),
  )("$name, while anything is $moment", async ({ moment, event: [happen, takeBack] }) => {
    const found: string[] = [];
    const { points } = await ownOf(course);
    for (const { name, point } of points) {
      const engine = await beginning(course);
      engine.meanwhile(point, moment, async (answer) => {
        await happen(engine);
        await engine.pass(15);
        answer();
        await engine.pass(60);
        await takeBack(engine);
      });
      await follow(engine);
      const problems = [...engine.problems(), ...engine.failures.map(String)];
      found.push(...problems.map((problem) => `${point}, ${name}: ${problem}`));
    }
    expect(points.length).toBeGreaterThan(10);
    expect(found).toEqual([]);
  });

  test("a fall after each write: another Controller goes on from there", async () => {
    const { first, last: total } = (await ownOf(course)).writes;
    expect(total - first).toBeGreaterThan(10);
    for (let last = first; last <= total; last++) {
      const engine = await beginning(course);
      engine.fallAfter(last);
      await follow(engine);
      expect([...engine.problems(), ...engine.failures], `after ${last} writes`).toEqual([]);
    }
  });
});

describe("a lie that the module cannot see, and who proves accuses it", () => {
  /** What the records say of the last delivery changes, and the agent has to end. */
  const judge = ({ run, set, occurrence: now }: Conducted, judgement: Judgement) =>
    set({
      occurrences: [{ ...now(), delivery: { ...now().delivery!, judgement } }],
      invocations: run().invocations.map((each) => ({
        ...each,
        end: { at: start, cause: "delivered" },
      })),
    });
  const approved = { kind: "approved", version: null, change: null } as const;

  test.each<{ lie: string; course: Course; at: string; tell: Act; accused: string }>([
    {
      lie: "the agent is gone, and it lives",
      course: corrected,
      at: "inspect 3",
      async tell({ machine }) {
        for (const process of machine.processes.values())
          Object.assign(process, { isHidden: true, isDeaf: true, isStuck: true });
      },
      accused: "a result is accepted with an agent alive",
    },
    {
      lie: "nobody gave an order",
      course: corrected,
      at: "inspect 3",
      async tell({ interrupt, set, run }) {
        const before = run();
        await interrupt();
        set(before);
      },
      accused: "a result is accepted after: interrupted",
    },
    {
      lie: "what it left was accepted",
      course: corrected,
      at: "inspect 1",
      tell: async (engine) => judge(engine, approved),
      accused: "a result is accepted, and what it left was not",
    },
    {
      lie: "the form of the result was accepted",
      course: corrected,
      at: "inspect 2",
      tell: async (engine) => judge(engine, approved),
      accused: "a result with a wrong form is accepted",
    },
    {
      lie: "the delivery does not count, and it was right",
      course: corrected,
      at: "inspect 3",
      tell: async (engine) => judge(engine, { kind: "discarded" }),
      accused: "an agent is born over a delivery that waits",
    },
    {
      lie: "it came back, and nobody knows why",
      course: corrected,
      at: "inspect 1",
      tell: async (engine) => judge(engine, { kind: "returned", text: "" }),
      accused: "an agent does not hear why its result came back",
    },
    {
      lie: "the code was not refused",
      course: refused,
      at: "sessions",
      tell: async ({ set }) => set({ sandbox: sandbox() }),
      accused: "an agent is born in a sandbox whose code was refused",
    },
  ])("$lie", async ({ course, at, tell, accused }) => {
    const { points } = await follow(await beginning(course));
    const engine = await beginning(course);
    engine.meanwhile(points.indexOf(at) + 1, "answered", () => tell(engine));
    // Some keep it from ever getting to the end.
    await follow(engine).catch(() => undefined);
    expect(engine.problems().join("\n")).toContain(accused);
  });

  test("it was not accepted yet", async () => {
    const { points } = await follow(await beginning(corrected));
    const engine = await beginning(corrected);
    let before = engine.run();
    engine.meanwhile(points.lastIndexOf("definition") + 1, "answered", async () => {
      before = engine.run();
    });
    await follow(engine);
    engine.set(before);
    await follow(engine);
    expect(engine.problems()).toContain("a result is accepted twice");
  });
});
