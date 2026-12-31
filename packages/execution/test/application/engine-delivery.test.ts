import { describe, expect, test } from "vitest";
import type { Move } from "../doubles/agent-script.ts";
import { sandbox } from "../invocation.ts";
import type { Judgement } from "../../src/domain/run.ts";
import { type Conducted, right } from "./conducting.ts";
import { type Act, beginning, casesOf, type Course, follow, prove, type Turn } from "./courses.ts";
import { start } from "./preparing.ts";
import { says } from "./starting.ts";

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

const lost = expect.objectContaining({ code: "failed" }) as object;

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
      { step: "publish", result: { version: "c2" } },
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

/** What only this file proves: to prepare a first agent and to start it is of `engine.test.ts`, and to publish, of `engine-publish.test.ts`. */
const own = { from: "turn", until: "request" };
prove("a delivery corrected, and out of the contract", () => beginning(corrected), own, casesOf());
prove("code refused", () => beginning(refused), { ...own, until: "prepare 2 " }, casesOf());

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
    await follow(engine, accused).catch(() => undefined);
    expect(engine.problems().join("\n")).toContain(accused);
  });

  test("the team gave another attempt", async () => {
    const engine = await beginning(refused);
    await engine.until(() => engine.run().stops.length > 0);
    await engine.until(engine.isLeft);
    engine.set({ stops: [] });
    engine.bell.wake();
    await follow(engine);
    const accused = "an agent is born after its code was refused, and nobody gave another attempt";
    expect(engine.problems()).toContain(accused);
  });

  test("it was not accepted yet", async () => {
    const { points } = await follow(await beginning(corrected));
    const engine = await beginning(corrected);
    let before = engine.run();
    engine.meanwhile(points.lastIndexOf("definition") + 1, "answered", async () => {
      before = engine.run();
    });
    await follow(engine);
    // What was told was heard.
    const { lastEvent, owed } = engine.run();
    engine.set({ ...before, lastEvent, owed });
    const accused = "a result is accepted twice";
    await follow(engine, accused);
    expect(engine.problems()).toContain(accused);
  });
});
