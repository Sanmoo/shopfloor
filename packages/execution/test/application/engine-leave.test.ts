import { describe, expect, test } from "vitest";
import { owe } from "../../src/domain/events.ts";
import type { Move } from "../doubles/agent-script.ts";
import { type Conducted, conducting, right } from "./conducting.ts";
import {
  type Act,
  beginning,
  broken,
  casesOf,
  type Course,
  follow,
  prove,
  type Turn,
  watch,
} from "./courses.ts";
import { start } from "./preparing.ts";
import { bash, says } from "./starting.ts";

const deliver: Move = { deliver: right };
const act = (happen: () => unknown): Move => ({
  async act() {
    await happen();
  },
});
/** What the agent changes is in no commit. */
const changes = ({ engine: { engineering }, place }: Turn): Move =>
  act(() => engineering.sandboxes.get(place)!.set("/workspace/checkout/a.ts", "of the agent"));
const commits = ({ engine: { engineering }, place }: Turn): Move =>
  act(() => engineering.commitIn(place, { "a.ts": "of the agent" }));
/** The first agent leaves something behind, and `then` happens while it works. The ones after it do it well. */
const cut =
  (then: (engine: Conducted) => unknown): Course =>
  (turn) =>
    turn.engine.run().invocations.length === 1
      ? [says, changes(turn), act(() => then(turn.engine)), bash]
      : [says, commits(turn), deliver];

/** The team interrupts it, and lets it go on while Engineering still saves the work. */
async function freedMeanwhile(isReached = true): Promise<Conducted> {
  const engine = await beginning(
    cut(async ({ silence, interrupt }) => {
      if (!isReached) await silence();
      await interrupt();
    }),
  );
  const { engineering, orders, free } = engine;
  const preserve = engineering.preserve.bind(engineering);
  engineering.preserve = async (request) => {
    if (request.final && orders.has("interrupted")) await free();
    return await preserve(request);
  };
  return engine;
}

/** The requester ends it, and Engineering cannot bring the work. */
const endedAtRisk = () =>
  beginning(
    cut(async ({ silence, end }) => {
      await silence();
      await end();
    }),
  );

/** Resources takes a while to open each sandbox. */
async function openingLate(): Promise<Conducted> {
  const engine: Conducted = conducting(() => {
    const place = engine.run().sandbox!.resource!;
    return [says, commits({ engine, place, told: "" }), deliver];
  });
  const { sandboxes } = engine;
  const request = sandboxes.request.bind(sandboxes);
  const asked = new Map<string, number>();
  sandboxes.request = async (one) => {
    const times = (asked.get(one.id) ?? 0) + 1;
    asked.set(one.id, times);
    if (times < 3) return { kind: "wait", reason: { code: "creating", text: "x" } } as const;
    return await request(one);
  };
  return engine;
}

/** Engineering breaks each time that it is asked to save the work, until the team asks about the stop. */
async function unsaved(): Promise<Conducted> {
  const engine = await beginning(cut(({ interrupt }) => interrupt()));
  const { engineering, run, free, orders } = engine;
  const preserve = engineering.preserve.bind(engineering);
  let isFixed = false;
  engine.team.fixes = () => {
    isFixed ||= run().stops.some(({ causes }) => causes[0]!.code === "not-preserved");
  };
  engineering.preserve = async (request) => {
    if (orders.has("interrupted")) await free();
    if (!isFixed) throw new Error(broken);
    return await preserve(request);
  };
  return engine;
}

/** The same, and Engineering does not reach the sandbox, until it answers again. */
async function comingBack(): Promise<Conducted> {
  const engine = await freedMeanwhile(false);
  const { run, comeBack, resolveStops, engineering, accusations } = engine;
  const isAtRisk = () =>
    run().stops.some(({ causes }) => causes.some(({ code }) => code === "not-preserved"));
  let isBack = false;
  engine.whenStopped = async () => {
    if (isBack || !isAtRisk()) return await resolveStops();
    isBack = true;
    await comeBack();
    if (isAtRisk() && engineering.silent.size === 0)
      accusations.push("the sandbox answers again, and its work is still at risk");
  };
  return engine;
}

test("freed while its work is saved: nobody goes back there, and the next agent gets the work in another sandbox", async () => {
  const engine = await follow(await freedMeanwhile());
  expect([...engine.problems(), ...engine.failures]).toEqual([]);
  const { invocations } = engine.run();
  expect(invocations).toMatchObject([{ sandbox: "sb1" }, { end: { cause: "delivered" } }]);
  expect(invocations[1]!.sandbox).not.toBe("sb1");
  expect(engine.occurrence()).toMatchObject({ attempt: 1 });
  // The Factory made a commit of what was in none.
  const { commit } = engine.occurrence().code!.checkouts[0]!;
  expect(engine.engineering.commits.get(commit)).toEqual({ "a.ts": "of the agent" });
  expect(engine.steering.events.received.map(({ kind }) => kind)).toEqual([
    "environmentReleased",
    "environmentNeeded",
    "environmentReleased",
  ]);
});

test("the sandbox answers again: its work is saved, and the slot comes back, without the team", async () => {
  const engine = await comingBack();
  const seen = watch(engine);
  await follow(engine);
  expect([...engine.problems(), ...engine.failures]).toEqual([]);
  expect(seen).toEqual([["not-preserved"], []]);
  expect(engine.kept.acts.size).toBe(0);
  expect(engine.occurrence()).toMatchObject({ attempt: 1, preservations: 3 });
});

test("the sandbox comes and goes, and Engineering never reaches it: it is asked about once more, and then only the team asks", async () => {
  const engine = await comingBack();
  const { until, run, comeBack, points, resolveStops, engineering } = engine;
  await until(() => run().stops.length > 0);
  const asked = () => points.filter((name) => name.startsWith("preserve"));
  for (let times = 0; times < 4; times++) await comeBack({ isWell: false });
  expect(asked()).toEqual(["preserve 1 final", "preserve 2 final"]);
  expect(run()).toMatchObject({ allocation: "a1", stops: [{ causes: [{}] }] });
  engineering.silent.clear();
  await resolveStops();
  await until(() => run().sandbox?.resource !== "sb1");
  expect(engine.accusations).toEqual([]);
  expect(asked()).toEqual(["preserve 1 final", "preserve 2 final", "preserve 3 final"]);
});

test("the requester ends it, and the work is at risk: the slot stays", async () => {
  const engine = await follow(await endedAtRisk());
  expect([...engine.problems(), ...engine.failures]).toEqual([]);
  expect(engine.run()).toMatchObject({
    retained: { allocation: "a1", episode: "episode of sb1" },
    stops: [],
  });
  expect(engine.steering.events.received).toEqual([]);
});

test("the requester does not answer for a while: what happens goes on, and it hears of everything in the end", async () => {
  const engine = await freedMeanwhile();
  engine.steering.events.failures = 7;
  await follow(engine);
  expect(engine.problems()).toEqual([]);
  expect(engine.failures).toHaveLength(7);
  expect(engine.run().outcome).toBe("concluded");
});

test("a lie, and who proves accuses it: an event was heard, and it was not", async () => {
  const engine = await freedMeanwhile();
  const { run, set, until, failures } = engine;
  await until(() => run().lastEvent === 1);
  set({ owed: [] });
  await until(() => failures.length > 0);
  expect(String(failures[0])).toContain("the event 2 of r1 came instead of 1");
});

test("a defect of Engineering: the run stops, and goes on when the team asks again", async () => {
  const engine = await unsaved();
  const seen = watch(engine);
  await follow(engine);
  expect(engine.problems()).toEqual([]);
  expect(seen).toEqual([["not-preserved"], []]);
  expect(engine.occurrence()).toMatchObject({ attempt: 1, preservations: 3 });
});

test("an agent changes a file and never delivers: nobody looked at what it left, and Engineering knows it", async () => {
  const engine = await beginning((turn) => [says, changes(turn)]);
  await engine.until(engine.isLeft);
  expect([...engine.problems(), ...engine.failures]).toEqual([]);
  expect(engine.run()).toMatchObject({ stops: [{ causes: [{ code: "output-invalid" }] }] });
  expect(engine.engineering.points.size).toBe(1);
});

const lets: Act = ({ free }) => free();
const nothing: Act = async () => undefined;
const freed = (["asked", "answered"] as const).map((moment) => ({
  name: "the team lets it go on",
  moment,
  event: [lets, nothing] as const,
}));
prove(
  "freed while its work is saved",
  () => freedMeanwhile(),
  { from: "preserve 1 final", until: "prepare" },
  // To suspend it, or to have no time left, keeps it from going on as an interruption does.
  casesOf().filter(({ name }) => !/suspends|no time|every stop/.test(name)),
);
prove(
  "ended with work at risk",
  endedAtRisk,
  { from: "machine" },
  casesOf([
    "the Installation stops",
    "the sandbox is gone",
    "Engineering cannot look",
    "Engineering cannot look, and the team gives it up",
    "the Controller falls, and the agent takes long to die",
  ]),
);
prove("a sandbox that opens late", openingLate, { until: "assemble" }, [
  ...freed,
  ...casesOf([
    "the team interrupts",
    "the requester ends it",
    "the Installation stops",
    "the Controller falls, and the agent takes long to die",
  ]),
]);
prove(
  "the sandbox answers again",
  comingBack,
  { from: "preserve 1 final", until: "prepare" },
  casesOf([
    "the team asks about every stop",
    "the requester ends it",
    "the Installation stops",
    "the sandbox is gone",
    "Engineering cannot look, and the team gives it up",
    "the Controller falls, and the agent takes long to die",
  ]),
);
prove(
  "Engineering breaks",
  unsaved,
  { from: "preserve 1 final", until: "accept" },
  casesOf([
    "the requester ends it",
    "the sandbox is gone",
    "the Controller falls, and the agent takes long to die",
  ]),
);

describe("a lie that the module cannot see, and who proves accuses it", () => {
  test.each<{
    lie: string;
    at: string;
    begin?: () => Promise<Conducted>;
    tell: Act;
    accused: string;
  }>([
    {
      lie: "the sandbox is not being left",
      at: "preserve 1 final",
      tell: async ({ run, set }) => set({ sandbox: { ...run().sandbox!, preservation: null } }),
      accused: "an agent is born in a sandbox that is being left",
    },
    {
      lie: "the work is safe",
      at: "preserve 1 final",
      async tell({ engineering, free }) {
        engineering.preserve = async () => {
          await free();
          return { kind: "preserved" };
        };
      },
      accused: "a slot is let go of with work that nobody saved",
    },
    {
      lie: "nobody uses the sandbox",
      at: "preserve 1 final",
      tell: async ({ run, set, bell }) => {
        const left = { ...run(), sandbox: null, allocation: null };
        set(owe(left, start, { kind: "environment-released", allocation: "a1" }));
        bell.wake();
      },
      accused: "a sandbox is forgotten, and it is still in use",
    },
    {
      lie: "nobody has to hear of the slot",
      at: "release",
      tell: async ({ set }) => set({ sandbox: null, allocation: null }),
      accused: "a slot is let go of, and nobody hears of it, or hears of another one",
    },
    {
      lie: "the agent is gone, and it lives",
      at: "ready",
      async tell({ machine }) {
        for (const process of machine.processes.values())
          Object.assign(process, { isHidden: true, isDeaf: true, isStuck: true });
      },
      accused: "a sandbox is let go of with an agent alive",
    },
    {
      lie: "nothing of the work is at risk",
      at: "release",
      begin: endedAtRisk,
      tell: async ({ run, set }) =>
        set({ sandbox: { ...run().sandbox!, preservation: { isFinal: true, answer: "safe" } } }),
      accused: "it is over with work that nobody saved, and nobody hears of it",
    },
    {
      lie: "the agent is gone, and the run may finish",
      at: "ready",
      begin: endedAtRisk,
      async tell({ machine }) {
        for (const process of machine.processes.values())
          Object.assign(process, { isHidden: true, isDeaf: true, isStuck: true });
      },
      accused: "it is over with an agent alive",
    },
  ])("$lie", async ({ at, begin = freedMeanwhile, tell, accused }) => {
    const { points } = await follow(await begin());
    const engine = await begin();
    engine.meanwhile(points.indexOf(at) + 1, "asked", () => tell(engine));
    // Some keep it from ever getting to the end.
    await follow(engine, accused).catch(() => undefined);
    expect(engine.problems().join("\n")).toContain(accused);
  });
});
