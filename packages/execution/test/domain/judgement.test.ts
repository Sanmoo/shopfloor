import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { describe, expect, test } from "vitest";
import type { Risk } from "../../src/api/types.ts";
import { endInvocation, noteSituation, proveGone } from "../../src/domain/cessation.ts";
import type { Invocation, RequiredEnd } from "../../src/domain/invocation.ts";
import { accept, type Inspection, judge, nextOf } from "../../src/domain/judgement.ts";
import { isWaitingForAgent } from "../../src/domain/preparation.ts";
import type { AgentStep, EndStep, Process } from "../../src/domain/process.ts";
import type { Delivery, Judgement, Occurrence, Run } from "../../src/domain/run.ts";
import { invocation, occurrence, resultWith, sandbox, working } from "../invocation.ts";
import { started } from "../started.ts";
import { stopFor } from "../stops.ts";
import { verify } from "./verify.ts";

const at = "2026-12-30T10:05:00.000Z";
const now = "2026-12-30T10:06:00.000Z";
const moment = { now, newId: () => "s1" };
const standard: Process = sampleDefinition().processes["standard"]!;

const turns = [{ from: at, to: at, markedAt: at }];
/** The agent delivered, and waits. */
const waiting = invocation({ turns });
const level: RequiredEnd = { at, cause: "level" };
const ceasing = invocation({ turns, end: level });
const over = invocation({ turns, end: level, goneAt: at, endedAt: at, commands: "stopped" });

const delivery = (judgement: Judgement | null = null): Delivery => ({
  number: 4,
  output: { alerts: [] },
  judgement,
});
const runWith = (agent: Invocation, change: Partial<Occurrence> = {}): Run => ({
  ...working(started),
  occurrences: [occurrence({ delivery: delivery(), ...change })],
  invocations: [agent],
});
const changed = { produced: true, exists: true, hasPullRequest: false };
const acceptable: Inspection = { kind: "acceptable", version: "c2", change: changed };
const approved: Judgement = { kind: "approved", version: "c2", change: changed };
const fact = { code: "content-changed", text: "o código mudou" };
const risk: Risk = {
  episode: "e1",
  cause: { code: "sandbox-silent", text: "o ambiente não responde" },
  safePoint: "c1",
  atRisk: [],
  dataMissing: true,
};
const judged = (run: Run, inspection: Inspection, problems: readonly string[] = []) =>
  judge(run, "0", inspection, problems, moment);
const framed = (problems: string) =>
  `The Factory did not accept this result. Fix every item below and deliver the whole result again.\n\n${problems}`;

/** The agent that waits, and the one of a delivery that outlived it: what is recorded at once in one, comes with the end of the other. */
const ended = (run: Run) =>
  endInvocation(
    proveGone(run, "i1", now),
    "i1",
    { sessions: [], messages: [], calls: [], queue: null },
    moment,
  );

test("it is right: approved, and the agent has nothing more to do", () => {
  const run = judged(runWith(waiting), acceptable);
  expect(run.occurrences[0]!.delivery).toEqual(delivery(approved));
  expect(run.invocations[0]!.end).toEqual({ at: now, cause: "delivered" });
  // Who asked first says why.
  const beside = judged(runWith(ceasing), acceptable);
  expect(beside.occurrences[0]!.delivery).toEqual(delivery(approved));
  expect(beside.invocations).toEqual([ceasing]);
  const alone = judged(runWith(over), acceptable);
  expect(alone.occurrences[0]!.delivery).toEqual(delivery(approved));
  expect(alone.invocations).toEqual([over]);
});

test("its form is wrong: it comes back twice in an attempt, with every problem, and the agent goes on", () => {
  for (const resends of [0, 1]) {
    const run = judged(runWith(waiting, { resends }), acceptable, ["title: required", "x: y"]);
    expect(run.occurrences[0]).toMatchObject({
      resends: resends + 1,
      isAttemptOpen: true,
      delivery: {
        number: 4,
        judgement: { kind: "returned", text: framed("title: required\nx: y") },
      },
    });
    expect(run.invocations).toEqual([waiting]);
  }
});

test("what it left is wrong: it comes back, however many times, and takes nothing from the ones of the form", () => {
  const reasons = [
    { code: "stash-pending", text: "There is a stash." },
    { code: "not-on-branch", text: "HEAD is not on the branch." },
  ];
  const run = judged(runWith(waiting, { resends: 2 }), { kind: "correctable", reasons });
  const text = framed("There is a stash.\nHEAD is not on the branch.");
  expect(run.occurrences[0]).toMatchObject({
    resends: 2,
    delivery: { judgement: { kind: "returned", text } },
  });
  expect(run.invocations).toEqual([waiting]);
});

/** The attempt after each one, what stops, and what became of the delivery and of the sandbox. */
const attempts = { used: 2, limit: 3 };
test.each<{
  name: string;
  run?: Partial<Occurrence>;
  inspection: Inspection;
  problems?: readonly string[];
  end: RequiredEnd;
  isOpen: boolean;
  causes: readonly object[];
  judgement: string;
  place?: object;
}>([
  {
    name: "the third one with a wrong form",
    run: { resends: 2 },
    inspection: acceptable,
    problems: ["title: required"],
    end: {
      at: now,
      cause: "output-rejected",
      fact: {
        code: "wrong-result",
        text: "O resultado veio fora do formato que o processo pede.",
      },
    },
    isOpen: false,
    causes: [{ code: "output-invalid", acts: ["grantAttempt"], attempts }],
    judgement: "returned",
    // What it left is right.
    place: { inspectedTurns: 1, savedTurns: 1 },
  },
  {
    name: "the third one without a result",
    run: { resends: 2, delivery: { number: 4, judgement: null } },
    inspection: { kind: "acceptable", version: null, change: null },
    problems: ["No result was delivered: call deliverResult."],
    end: {
      at: now,
      cause: "output-rejected",
      fact: { code: "nothing-delivered", text: "O agente terminou sem entregar o resultado." },
    },
    isOpen: false,
    causes: [{ code: "output-invalid", fact: { code: "nothing-delivered" } }],
    judgement: "returned",
  },
  {
    name: "the integrity of the code is lost",
    inspection: { kind: "integrity-lost", fact },
    end: { at: now, cause: "integrity-lost", fact },
    isOpen: false,
    causes: [{ code: "failed", fact, acts: ["grantAttempt"], attempts }],
    judgement: "discarded",
    place: { hasRefused: true },
  },
  {
    name: "it could not be brought",
    inspection: { kind: "not-preserved", risk },
    end: { at: now, cause: "not-preserved", risk },
    isOpen: true,
    causes: [
      {
        code: "not-preserved",
        fact: risk.cause,
        acts: ["checkAgain", "continueFromSafePoint"],
        details: { kind: "risk", risk },
      },
    ],
    judgement: "not-preserved",
  },
  {
    name: "the same, and nobody can accept the loss",
    inspection: { kind: "not-preserved", risk: { ...risk, episode: null } },
    end: { at: now, cause: "not-preserved", risk: { ...risk, episode: null } },
    isOpen: true,
    causes: [{ code: "not-preserved", acts: ["checkAgain"] }],
    judgement: "not-preserved",
  },
  {
    name: "the sandbox was gone before",
    inspection: { kind: "not-inspectable" },
    end: { at: now, cause: "sandbox-lost", failsAttempt: false },
    isOpen: true,
    causes: [],
    judgement: "discarded",
    place: { isLost: true },
  },
])(
  "$name: the agent ends, and only then comes what it causes; at once, without an agent",
  ({ run: change = {}, inspection, problems = [], end, isOpen, causes, judgement, place = {} }) => {
    const asked = judged(runWith(waiting, change), inspection, problems);
    expect(asked.invocations[0]!.end).toEqual(end);
    expect(asked).toMatchObject({ stops: [], occurrences: [{ isAttemptOpen: true }] });
    const after = {
      sandbox: sandbox(place),
      occurrences: [
        { isAttemptOpen: isOpen, delivery: { number: 4, judgement: { kind: judgement } } },
      ],
      stops: causes.length === 0 ? [] : [{ position: "0", causes }],
    };
    expect(ended(asked)).toMatchObject(after);
    expect(judged(runWith(over, change), inspection, problems)).toMatchObject(after);
    // Somebody else asked for the end: what it causes would be lost. It is judged again after it.
    const beside = runWith(ceasing, change);
    expect(judged(beside, inspection, problems)).toBe(beside);
  },
);

test("the sandbox was gone before: to hear it again does not take the attempt", () => {
  for (const agent of [waiting, over]) {
    const run = judged(runWith(agent), { kind: "not-inspectable" });
    const heard = noteSituation(run, "sb1", "ceased", moment);
    expect((agent === waiting ? ended(heard) : heard).occurrences[0]!.isAttemptOpen).toBe(true);
  }
});

const unreadable = { stop: "s1", openedAt: at, position: null, step: null };
const cause = { fact, acts: [], attempts: null, spent: null, limits: null, profiles: [] };
test.each<[string, Run, boolean, ReturnType<typeof nextOf>]>([
  ["nothing was delivered", runWith(waiting, { delivery: null }), true, null],
  ["the agent waits", runWith(waiting), true, "judge"],
  ["a fall left it alone, and it may still act", runWith(waiting), false, null],
  ["it has to end", runWith(ceasing), true, null],
  ["it ended", runWith(over), false, "judge"],
  ["a command of it may go on", runWith({ ...over, commands: "unproven" }), false, null],
  ["nobody will ever prove it", runWith({ ...over, commands: "abandoned" }), false, "judge"],
  [
    "it was approved, and the agent lives",
    runWith(ceasing, { delivery: delivery(approved) }),
    true,
    null,
  ],
  [
    "it was approved, and it ended",
    runWith(over, { delivery: delivery(approved) }),
    false,
    "accept",
  ],
  [
    "it came back",
    runWith(waiting, { delivery: delivery({ kind: "returned", text: "x" }) }),
    true,
    null,
  ],
  [
    "it was not preserved",
    runWith(over, { delivery: delivery({ kind: "not-preserved" }) }),
    false,
    null,
  ],
  ["it does not count", runWith(over, { delivery: delivery({ kind: "discarded" }) }), false, null],
  [
    "the process cannot be read",
    {
      ...runWith(over),
      stops: [{ ...unreadable, causes: [{ ...cause, code: "process-unreadable", details: null }] }],
    },
    false,
    null,
  ],
  [
    "the reserve is over: it does not hold what was delivered",
    {
      ...runWith(over),
      stops: [{ ...unreadable, causes: [{ ...cause, code: "reserve-exhausted", details: null }] }],
    },
    false,
    "judge",
  ],
])("what a delivery waits for: %s", (_name, run, isAttended, expected) => {
  expect(nextOf(run, "0", () => isAttended)).toBe(expected);
});

describe("what could not be brought is judged once more: the risk is over with any other answer", () => {
  const asked = stopFor(runWith(over), ["not-preserved"], { now: at, newId: () => "p1" });
  test.each<[string, Inspection, readonly string[], string, readonly object[]]>([
    ["it is right", acceptable, [], "approved", []],
    ["its form is wrong", acceptable, ["title: required"], "returned", []],
    ["what it left is wrong", { kind: "correctable", reasons: [fact] }, [], "returned", []],
    ["the sandbox is gone", { kind: "not-inspectable" }, [], "discarded", []],
    [
      "it is refused for good: another stop",
      { kind: "integrity-lost", fact },
      [],
      "discarded",
      [{ stop: "s1", causes: [{ code: "failed", fact }] }],
    ],
  ])("%s", (_name, inspection, problems, judgement, open) => {
    const run = judged(asked, inspection, problems);
    expect(run.occurrences[0]!.delivery!.judgement!.kind).toBe(judgement);
    expect(run).toMatchObject({ stops: open, resolvedStops: ["p1"] });
    expect(run.stops).toHaveLength(open.length);
  });
  test("it still cannot be brought: the same stop, with what is at risk now", () => {
    const other = { ...risk, episode: null, atRisk: [fact] };
    const run = judged(asked, { kind: "not-preserved", risk: other });
    const details = { kind: "risk", risk: other };
    const causes = [{ code: "not-preserved", acts: ["checkAgain"], details }];
    expect(run).toMatchObject({ stops: [{ stop: "p1", causes }], resolvedStops: [] });
    expect(run.occurrences[0]!.delivery).toEqual(delivery({ kind: "not-preserved" }));
  });
});

test.each<[string, Judgement | null, boolean]>([
  ["nobody judged it", null, false],
  ["it was approved", approved, false],
  ["it was not preserved", { kind: "not-preserved" }, false],
  ["it came back", { kind: "returned", text: "x" }, true],
  ["it does not count", { kind: "discarded" }, true],
])("another agent takes the place of a delivery: %s", (_name, judgement, isSo) => {
  const run = {
    ...runWith(over, { delivery: delivery(judgement) }),
    sandbox: sandbox({ savedTurns: 1 }),
  };
  expect(isWaitingForAgent(run, run.occurrences[0]!)).toBe(isSo);
});

describe("the result", () => {
  const output = { alerts: ["Look."], justification: "It was done." };
  const acceptedWith = (
    judgement: Judgement,
    process = standard,
    change: Partial<Run> = {},
  ): Run => {
    const ready = runWith(over, { delivery: { number: 4, output, judgement } });
    return accept({ ...ready, ...change }, "0", process, moment);
  };

  test("with a version: the decision, and the publication is due", () => {
    const run = acceptedWith(approved);
    expect(run.occurrences).toMatchObject([
      {
        isAttemptOpen: false,
        delivery: null,
        result: { output, version: "c2", change: changed, acceptedAt: now },
      },
      {
        position: "2",
        step: "publish",
        since: now,
        attempt: 0,
        // What the agent left out is not asked.
        publication: {
          version: "c2",
          title: null,
          body: null,
          show: [{ kind: "alerts", alerts: ["Look."] }],
          request: 0,
          phase: "due",
        },
        result: null,
      },
    ]);
    expect(run).toMatchObject({
      decisions: [{ position: "1", case: "otherwise" }],
      end: null,
      stops: [],
    });
    expect(verify(standard, run)).toEqual([]);
  });

  const unchanged = { produced: false, exists: false, hasPullRequest: false };
  const nothingNew: Judgement = { kind: "approved", version: null, change: unchanged };
  test("without one: the end, with what the team has to see", () => {
    const run = acceptedWith(nothingNew);
    expect(run.occurrences).toHaveLength(1);
    expect(run).toMatchObject({ decisions: [{ position: "1", case: 0 }], stops: [] });
    expect(run.end).toEqual({
      position: "1/c0/0",
      outcome: "needsIntervention",
      show: [{ kind: "text", title: "Por que nada mudou", text: "It was done." }],
    });
    expect(verify(standard, run)).toEqual([]);
  });

  test("the end shows a list, and neither what the agent left out nor what is not of a result", () => {
    const [build] = standard.entries.implement as readonly [AgentStep];
    const of = (field: string) => ({ from: "result", step: "build", field }) as const;
    const end: EndStep = {
      kind: "end",
      name: "done",
      outcome: "complete",
      show: [
        { title: null, value: of("alerts") },
        { title: "Título", value: of("title") },
        { title: "Mudou", value: { from: "change", step: "build", fact: "exists" } },
        { title: "Outra", value: { ...of("alerts"), step: "review" } },
      ],
    };
    const process = { ...standard, entries: { implement: [build, end] } };
    expect(acceptedWith(approved, process).end).toEqual({
      position: "1",
      outcome: "complete",
      show: [{ kind: "alerts", alerts: ["Look."] }],
    });
  });

  test("a condition that lacks a value: a stop that no act resolves, and nothing else", () => {
    const run = acceptedWith({ kind: "approved", version: null, change: null });
    expect(run).toMatchObject({ decisions: [], end: null });
    expect(run.occurrences).toHaveLength(1);
    expect(run.stops).toMatchObject([
      {
        position: "1",
        causes: [
          {
            code: "condition-without-value",
            fact: { text: "Uma condição do processo ficou sem valor." },
            acts: [],
          },
        ],
      },
    ]);
    expect(verify(standard, run)).toEqual([]);
  });

  describe("the last message used up the reserve", () => {
    const reserve = { version: 2, minutes: 0, costMicroUsd: 0 };
    test("it holds what comes next", () =>
      expect(acceptedWith(approved, standard, { reserve })).toMatchObject({
        occurrences: [{ result: { version: "c2" } }, { position: "2" }],
        stops: [{ position: null, causes: [{ code: "reserve-exhausted" }] }],
      }));
    test("with nothing left to do, it holds nothing", () =>
      expect(acceptedWith(nothingNew, standard, { reserve })).toMatchObject({
        end: { position: "1/c0/0" },
        stops: [],
      }));
  });

  test("nothing stops the activity any more, and what stops the whole run does", () => {
    const now = { now: at, newId: () => "p1" };
    const own = stopFor(runWith(over), ["access-blocked"], now);
    const { stops } = stopFor(own, ["reserve-exhausted"], { ...now, newId: () => "p2" });
    const run = acceptedWith(approved, standard, { stops });
    expect(run).toMatchObject({ stops: [{ stop: "p2" }], resolvedStops: ["p1"] });
  });

  test("what was already there is not recorded again", () => {
    const publish = occurrence({ position: "2", step: "publish" });
    const decisions = [{ position: "1", case: "otherwise" }] as const;
    const first = occurrence({ result: resultWith(true), delivery: null });
    const ready = runWith(over, { position: "2", delivery: delivery(approved) });
    const [last] = ready.occurrences;
    const run = accept({ ...ready, occurrences: [first, last!], decisions }, "2", standard, moment);
    expect(run.occurrences.map(({ position }) => position)).toEqual(["0", publish.position]);
    expect(run).toMatchObject({ decisions, end: { position: "3" } });
  });
});
