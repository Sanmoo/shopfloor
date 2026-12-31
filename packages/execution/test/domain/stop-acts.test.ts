import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { describe, expect, test } from "vitest";
import type { Position, StopAct, StopCode } from "../../src/api/types.ts";
import { noteSituation } from "../../src/domain/cessation.ts";
import { requireEndAtLimits } from "../../src/domain/limits.ts";
import { isWaitingForAgent } from "../../src/domain/preparation.ts";
import type { Judgement, Occurrence, Run } from "../../src/domain/run.ts";
import {
  actOn,
  askAlone,
  checkAgain,
  continueFromSafePoint,
  type Decided,
  grantAttempt,
  proceed,
  restartQueue,
  setLimit,
} from "../../src/domain/stop-acts.ts";
import { beginSaving, giveUpSaving } from "../../src/domain/saving.ts";
import * as stops from "../../src/domain/stops.ts";
import { occurrence, sandbox } from "../invocation.ts";
import { started } from "../started.ts";
import { stopFor } from "../stops.ts";

const at = "2026-12-30T10:05:00.000Z";
const momentOf = (id: string) => ({ now: at, newId: () => id });
const fact = { code: "a-code", text: "um texto" };
const process = sampleDefinition().processes["standard"]!;

/** The last attempt ended, and there is time and money. */
const last = occurrence({ attempt: 3, isAttemptOpen: false });
const runWith = (change: Partial<Occurrence> = {}): Run => ({
  ...started,
  allocation: "a1",
  sandbox: sandbox(),
  occurrences: [{ ...last, ...change }],
});
const delivered = (judgement: Judgement | null) => ({
  isAttemptOpen: true,
  delivery: { number: 4, output: { alerts: [] }, judgement },
});

const openWith = (run: Run, codes: readonly StopCode[], id = "p1") =>
  stopFor(run, codes, momentOf(id));

type Known = Parameters<typeof checkAgain>[2];
const acts: Readonly<Record<StopAct, (run: Run, stop: string, known?: Known) => Decided<object>>> =
  {
    grantAttempt: (run, stop) =>
      actOn(run, stop, "grantAttempt", (open) => grantAttempt(run, open)),
    checkAgain: (run, stop, known = process) =>
      actOn(run, stop, "checkAgain", (open) => checkAgain(run, open, known, momentOf("p2"))),
    proceed: (run, stop) => actOn<object>(run, stop, "proceed", (open) => proceed(run, open)),
    setLimit: (run, stop) =>
      actOn<object>(run, stop, "setLimit", (open) =>
        setLimit(run, open, { limit: "minutes", value: 120 }),
      ),
    restartQueue: (run, stop) =>
      actOn(run, stop, "restartQueue", (open) => restartQueue(run, open)),
    continueFromSafePoint: (run, stop) =>
      actOn(run, stop, "continueFromSafePoint", (open) => continueFromSafePoint(run, open)),
  };
const names = Object.keys(acts) as StopAct[];
const done = (...remaining: StopCode[]) => ({ kind: "done", remaining });
const causesOf = (run: Run) => run.stops.map(({ causes }) => causes.map(({ code }) => code));

/** What each one of the acts does to a stop with only that cause. The ones that are not there do not apply. */
const table: Readonly<Record<StopCode, Partial<Readonly<Record<StopAct, "resolves" | "stays">>>>> =
  {
    "attempts-exhausted": { grantAttempt: "resolves" },
    failed: { grantAttempt: "resolves" },
    "output-invalid": { grantAttempt: "resolves" },
    "preparation-blocked": { checkAgain: "resolves" },
    "process-unreadable": { checkAgain: "resolves" },
    "queue-exhausted": { restartQueue: "resolves" },
    "access-blocked": { checkAgain: "resolves" },
    "time-exhausted": { setLimit: "stays", proceed: "resolves" },
    "cost-exhausted": { setLimit: "stays", proceed: "resolves" },
    "reserve-exhausted": { proceed: "resolves" },
    "not-preserved": { checkAgain: "stays", continueFromSafePoint: "resolves" },
    "native-held": { checkAgain: "resolves" },
    "native-refused": { grantAttempt: "resolves" },
    // Who publishes looks again, and its answer resolves it.
    "native-unresolved": {},
    "internal-failure": { checkAgain: "resolves" },
    "condition-without-value": {},
  };

describe.each(Object.entries(table) as [StopCode, (typeof table)[StopCode]][])(
  "%s",
  (code, row) => {
    const run = openWith(runWith(delivered({ kind: "not-preserved" })), [code]);
    test.each(names)("%s", (act) => {
      const { run: after, answer } = acts[act](run, "p1");
      const { stops: left, resolvedStops } = after;
      expect({ answer, open: left.map(({ stop }) => stop), resolvedStops }).toEqual(
        {
          "does not apply": { answer: { kind: "not-applicable" }, open: ["p1"], resolvedStops: [] },
          stays: { answer: done(code), open: ["p1"], resolvedStops: [] },
          resolves: { answer: done(), open: [], resolvedStops: ["p1"] },
        }[row[act] ?? "does not apply"],
      );
      // Only who sets a limit, and only that one, gives time or money.
      const { limits } = after.occurrences[0]!;
      expect(after.reserve).toEqual(run.reserve);
      expect(limits.costMicroUsd).toBe(12_500_000);
      expect(limits.minutes).toBe(act === "setLimit" && row.setLimit ? 120 : 90);
      expect(after.occurrences[0]!.spent).toEqual(run.occurrences[0]!.spent);
      expect(after.invocations).toEqual(run.invocations);
    });
  },
);

test.each<{
  codes: readonly StopCode[];
  steps: readonly (readonly [StopAct, readonly StopCode[]])[];
}>([
  {
    codes: ["attempts-exhausted", "queue-exhausted"],
    steps: [
      ["restartQueue", ["attempts-exhausted"]],
      ["grantAttempt", []],
    ],
  },
  {
    codes: ["attempts-exhausted", "queue-exhausted"],
    steps: [
      ["grantAttempt", ["queue-exhausted"]],
      ["restartQueue", []],
    ],
  },
  {
    codes: ["time-exhausted", "cost-exhausted"],
    steps: [
      ["setLimit", ["time-exhausted", "cost-exhausted"]],
      ["proceed", []],
    ],
  },
  // The sandbox went while the time was over, in the last attempt.
  {
    codes: ["time-exhausted", "attempts-exhausted"],
    steps: [
      ["proceed", ["attempts-exhausted"]],
      ["grantAttempt", []],
    ],
  },
  {
    codes: ["not-preserved", "internal-failure"],
    steps: [["checkAgain", ["not-preserved"]]],
  },
  // The sandbox was lost with the work: there is nothing left to look at.
  {
    codes: ["not-preserved", "attempts-exhausted"],
    steps: [
      ["checkAgain", ["not-preserved", "attempts-exhausted"]],
      ["grantAttempt", ["not-preserved"]],
    ],
  },
])("$codes together: over only without any of them", ({ codes, steps }) => {
  let run = openWith(runWith(delivered({ kind: "not-preserved" })), codes);
  expect(causesOf(run)).toEqual([codes]);
  for (const [act, remaining] of steps) {
    const next = acts[act](run, "p1");
    expect(next.answer).toEqual(done(...remaining));
    expect(causesOf(next.run)).toEqual(remaining.length > 0 ? [remaining] : []);
    run = next.run;
  }
});

test("a stop of the activity and one of the whole run are two, and each act is of one of them", () => {
  const first = openWith(runWith(), ["time-exhausted", "queue-exhausted"]);
  const run = openWith(first, ["reserve-exhausted"], "p2");
  const { run: after, answer } = acts.proceed(run, "p2");
  expect(answer).toEqual(done());
  expect(after).toMatchObject({ stops: [{ stop: "p1" }], resolvedStops: ["p2"] });
  const { run: other } = acts.restartQueue(run, "p1");
  expect(causesOf(other)).toEqual([["time-exhausted"], ["reserve-exhausted"]]);
});

describe("an act that comes late", () => {
  const resolved = acts.grantAttempt(openWith(runWith(), ["attempts-exhausted"]), "p1").run;
  test.each(names)("%s: the stop is over, and the one that opened in its place stays", (act) => {
    const run = openWith(resolved, ["attempts-exhausted", "time-exhausted"], "p2");
    expect(acts[act](run, "p1")).toEqual({ run, answer: { kind: "already-resolved" } });
  });
  test.each(names)("%s, on a stop that the run never had", (act) => {
    expect(() => acts[act](resolved, "p7")).toThrow("the run never had the stop p7");
  });
});

describe("grantAttempt", () => {
  test.each([
    ["the last one", 3, 4],
    ["after it had one more", 5, 6],
    // It failed for good, and there were others.
    ["the first of three", 1, 3],
  ])("%s", (_name, attempt, attempts) => {
    const limits = { ...last.limits, attempts: Math.max(3, attempt) };
    const run = openWith(runWith({ attempt, limits }), ["failed"]);
    const { run: after } = acts.grantAttempt(run, "p1");
    expect(after.occurrences[0]).toEqual({
      ...run.occurrences[0]!,
      limits: { ...limits, attempts },
    });
  });
});

test("restartQueue: the first profile, whatever failed before", () => {
  const tried = [{ model: "m", reason: fact }];
  const queue = { id: "q1", index: 1, tried, withoutQuota: [] };
  const run = openWith(runWith({ queue }), ["queue-exhausted"]);
  expect(acts.restartQueue(run, "p1").run.occurrences[0]).toMatchObject({ queue: null });
});

describe("proceed: what is still used up", () => {
  const spent = { seconds: 90 * 60, costMicroUsd: 12_500_000, unknownMessages: 0 };
  const little = { version: 2, minutes: 90, costMicroUsd: 12_500_000 };
  const much = { version: 2, minutes: 900, costMicroUsd: 99_000_000 };
  const less = { ...spent, seconds: 1 };
  test.each<{ name: string; run: Partial<Run>; own: object; code: StopCode; lacking: string[] }>([
    {
      name: "the time",
      run: { reserve: much },
      own: { spent: { ...spent, costMicroUsd: 1 } },
      code: "time-exhausted",
      lacking: ["occurrence-time"],
    },
    {
      name: "the cost, also when only the time stopped it",
      run: { reserve: much },
      own: { spent: less },
      code: "time-exhausted",
      lacking: ["occurrence-cost"],
    },
    {
      name: "both",
      run: { reserve: much },
      own: { spent },
      code: "cost-exhausted",
      lacking: ["occurrence-time", "occurrence-cost"],
    },
    {
      name: "the ones of the run hold the activity too",
      run: { reserve: little },
      own: { spent, limits: { attempts: 3, minutes: 91, costMicroUsd: 12_500_001 } },
      code: "time-exhausted",
      lacking: ["reserve-time", "reserve-cost"],
    },
    {
      name: "of the run, only its own",
      run: { reserve: little },
      own: { spent: less },
      code: "reserve-exhausted",
      lacking: ["reserve-cost"],
    },
  ])("$name", ({ run: change, own, code, lacking }) => {
    const run = openWith({ ...runWith(own), ...change }, [code]);
    expect(acts.proceed(run, "p1")).toEqual({ run, answer: { kind: "no-balance", lacking } });
  });
});

describe("setLimit", () => {
  const spent = { seconds: 90 * 60, costMicroUsd: 1, unknownMessages: 0 };
  const run = openWith(runWith({ spent }), ["time-exhausted"]);
  const set = (limit: "minutes" | "cost", value: number) =>
    actOn(run, "p1", "setLimit", (open) => setLimit(run, open, { limit, value }));

  test.each([
    ["minutes", 120, { minutes: 120, costMicroUsd: 12_500_000 }],
    ["cost", 7, { minutes: 90, costMicroUsd: 7 }],
    // Less than what was spent: it is what the team wants, and nothing goes on with it.
    ["minutes", 1, { minutes: 1, costMicroUsd: 12_500_000 }],
  ] as const)("%s to %d: the stop stays, and says the limits of now", (limit, value, limits) => {
    const { run: after, answer } = set(limit, value);
    expect(answer).toEqual(done("time-exhausted"));
    expect(after.occurrences[0]!.limits).toEqual({ attempts: 3, ...limits });
    expect(after.stops).toMatchObject([{ stop: "p1", causes: [{ limits, spent }] }]);
  });
  test("with one less than what was spent, it does not proceed", () => {
    const { run: after } = set("minutes", 1);
    expect(acts.proceed(after, "p1").answer).toEqual({
      kind: "no-balance",
      lacking: ["occurrence-time"],
    });
  });
  test.each([
    ["minutes", "os minutos não são um número inteiro acima de zero"],
    ["cost", "o custo não é um número inteiro acima de zero"],
  ] as const)("%s: zero, a fraction and less than zero", (limit, reason) => {
    for (const value of [0, 1.5, -1])
      expect(set(limit, value)).toEqual({ run, answer: { kind: "invalid", reason } });
  });
});

test("the reserve that changes is the one that the stop of the run says, and not the one of the activity", () => {
  const first = openWith(runWith(), ["time-exhausted"]);
  const run = openWith(first, ["reserve-exhausted", "process-unreadable"], "p2");
  const reserve = { version: 2, minutes: 7, costMicroUsd: 8 };
  const { stops: shown } = stops.showLimits(requireEndAtLimits({ ...run, reserve }, at));
  expect(shown).toMatchObject([
    { causes: [{ limits: { minutes: 90, costMicroUsd: 12_500_000 } }] },
    { causes: [{ limits: { minutes: 7, costMicroUsd: 8 } }, { limits: null }] },
  ]);
});

describe("checkAgain", () => {
  test.each<[string, Judgement | null]>([
    ["could not be brought", { kind: "not-preserved" }],
    // The question that is still out may have been asked before the team fixed it.
    ["is being asked about", null],
  ])("the work that %s: the same output gets another number", (_name, judgement) => {
    const own = delivered(judgement);
    const run = openWith(runWith(own), ["not-preserved"]);
    const { run: after } = acts.checkAgain(run, "p1");
    expect(after.occurrences[0]!.delivery).toEqual({ ...own.delivery, number: 5, judgement: null });
    expect(after.stops).toEqual(run.stops);
  });

  test("the sandbox was lost with the work: nobody can look at it any more, and the stop is over", () => {
    const own = delivered({ kind: "discarded" });
    const run = openWith(runWith(own), ["not-preserved"]);
    const { run: after, answer } = acts.checkAgain(run, "p1");
    expect(answer).toEqual(done());
    expect(after.occurrences[0]!.delivery).toEqual(own.delivery);
  });

  test("a defect: the operation that begins another series", () => {
    const run = openWith(runWith(), ["internal-failure"]);
    const [open] = run.stops;
    expect(checkAgain(run, open!, process, momentOf("p2")).failed).toEqual(["accept-result"]);
    const blocked = openWith(runWith(), ["preparation-blocked"]);
    expect(checkAgain(blocked, blocked.stops[0]!, process, momentOf("p2")).failed).toEqual([]);
  });

  describe("a process that nobody could read, not even at the start", () => {
    const unread: Run = { ...started, occurrences: [], stops: [] };
    const run = openWith(unread, ["process-unreadable"]);
    test("now it can be read: the first activity is due", () => {
      const occurrences = [{ ...started.occurrences[0]!, since: at }];
      const { run: after } = acts.checkAgain(run, "p1");
      expect(after).toEqual({ ...started, occurrences, resolvedStops: ["p1"] });
    });
    test("it still cannot: that stop is over, and another one says it", () => {
      const { run: after, answer } = acts.checkAgain(run, "p1", null);
      expect(answer).toEqual(done());
      expect(after).toMatchObject({
        occurrences: [],
        stops: [{ stop: "p2", position: null, causes: [{ code: "process-unreadable" }] }],
        resolvedStops: ["p1"],
      });
    });
  });
  test("a process that could be read at the start: what was done stays", () => {
    const run = openWith(runWith(), ["process-unreadable"]);
    expect(acts.checkAgain(run, "p1").run.occurrences).toEqual(run.occurrences);
  });
});

describe("the work of a sandbox could not be saved", () => {
  const moment = momentOf("p1");
  const run = runWith({ ...delivered(null), attempt: 2 });
  const noted = (current: Run, isFinal: boolean) =>
    giveUpSaving(beginSaving(current, isFinal), moment);

  test.each([true, false])("asked again: with another number. Left for good: %s", (isFinal) => {
    const { run: after, answer } = acts.checkAgain(noted(run, isFinal), "p1");
    expect(answer).toEqual(done("not-preserved"));
    expect(after).toMatchObject({
      // Nobody asks about the delivery: who saves the work comes first.
      occurrences: [{ preservations: 2, delivery: { number: 4 } }],
      sandbox: { preservation: { isFinal, answer: null } },
      stops: [{ stop: "p1" }],
    });
    // Somebody else asks while nobody answered yet: it is the same question.
    expect(acts.checkAgain(after, "p1")).toEqual({ run: after, answer, failed: [] });
  });

  test("the sandbox is gone: Engineering is already asked again", () => {
    const lost = noteSituation(noted(run, true), "sb1", "ceased", moment);
    expect(acts.checkAgain(lost, "p1")).toMatchObject({ answer: done("not-preserved"), run: lost });
  });

  test("the team gives it up, also when the stop does not offer it: nothing else is asked", () => {
    const stopped = noted(run, true);
    expect(stopped.stops[0]!.causes[0]!.acts).toEqual(["checkAgain"]);
    const { run: after, answer } = acts.continueFromSafePoint(stopped, "p1");
    expect(answer).toEqual(done());
    expect(after).toMatchObject({
      occurrences: [{ preservations: 1, delivery: { judgement: { kind: "discarded" } } }],
      sandbox: { isDiscarded: true, preservation: { isFinal: true, answer: "safe" } },
      stops: [],
    });
  });

  test("the team gives it up while it is judged once more, and then the sandbox is gone: the attempt goes on", () => {
    const stopped = openWith(runWith(delivered({ kind: "not-preserved" })), ["not-preserved"]);
    const { run: after } = acts.continueFromSafePoint(askAlone(stopped, "sb1"), "p1");
    const lost = noteSituation(after, "sb1", "ceased", momentOf("p2"));
    expect(lost).toMatchObject({ occurrences: [{ attempt: 3, isAttemptOpen: true }], stops: [] });
  });

  test("the first stop is about something else: what is at risk is asked about all the same", () => {
    const unread = stops.stopForUnreadableProcess(runWith(), momentOf("p0"));
    const both = openWith(
      { ...unread, occurrences: runWith(delivered({ kind: "not-preserved" })).occurrences },
      ["not-preserved"],
    );
    expect(askAlone(both, "sb1").askedAlone).toEqual(["p1"]);
  });
});

describe("the sandbox answers again", () => {
  const moment = momentOf("p1");
  const risky = { version: 1, level: "interrupted" } as const;
  const noted = (isFinal: boolean) =>
    giveUpSaving(beginSaving({ ...runWith(), level: risky }, isFinal), moment);
  const judged = openWith(runWith(delivered({ kind: "not-preserved" })), ["not-preserved"]);
  /** How many times it was asked, and what became of the last one. */
  const questionIn = ({ occurrences: [first], sandbox: place }: Run) => ({
    saving: [first!.preservations, place!.preservation?.answer],
    judging: [first!.delivery?.number, first!.delivery?.judgement],
  });

  describe.each<[string, Run]>([
    ["the last question was the final one", noted(true)],
    ["the sandbox was going on", noted(false)],
    ["nobody could look at the delivery", judged],
  ])("%s", (_name, stopped) => {
    const asked = askAlone(stopped, "sb1");
    test("what the team would ask is asked once, and the stop stays", () => {
      const { run: byTheTeam } = acts.checkAgain(stopped, "p1");
      expect(questionIn(byTheTeam)).not.toEqual(questionIn(stopped));
      expect(asked).toEqual({ ...byTheTeam, askedAlone: ["p1"] });
    });
    test("while nobody answers: nothing else is asked", () => {
      expect(askAlone(asked, "sb1")).toBe(asked);
    });
    test("the team asked just before: its question goes on, and nothing is spent", () => {
      const { run } = acts.checkAgain(stopped, "p1");
      expect(askAlone(run, "sb1")).toBe(run);
    });
    test("it is at risk again: only the team asks from then on", () => {
      const run = { ...stopped, askedAlone: asked.askedAlone };
      expect(askAlone(run, "sb1")).toBe(run);
      expect(questionIn(acts.checkAgain(run, "p1").run)).toEqual(questionIn(asked));
    });
    test("another stop has its own", () => {
      const run = { ...stopped, askedAlone: ["p0"] };
      expect(askAlone(run, "sb1")).toEqual({ ...asked, askedAlone: ["p0", "p1"] });
    });
    test("another sandbox, or a run that has to end: nothing", () => {
      expect(askAlone(stopped, "sb0")).toBe(stopped);
      const ended = { ...stopped, level: { version: 2, level: "ended" } } as const;
      expect(askAlone(ended, "sb1")).toBe(ended);
    });
  });

  test("a run that goes on, that stopped for something else, or whose work nobody can look at any more: nothing", () => {
    const free = runWith(delivered({ kind: "not-preserved" }));
    const other = openWith(free, ["attempts-exhausted", "native-held", "internal-failure"]);
    const gone = openWith(runWith(delivered({ kind: "discarded" })), ["not-preserved"]);
    for (const run of [free, other, gone]) expect(askAlone(run, "sb1")).toBe(run);
  });
});

describe("a defect", () => {
  const work = { operation: "run-activity", times: 6 } as const;
  const stopped = stops.stopForDefect(runWith({ isAttemptOpen: true }), "0", work, momentOf("p1"));
  const isDue = (run: Run) => isWaitingForAgent(run, run.occurrences[0]!);

  test("what it says, and the same stop when it fails once more", () => {
    const cause = {
      code: "internal-failure",
      fact: { code: "operation-failed", text: "Um defeito da Factory impediu esta etapa." },
      acts: ["checkAgain"],
      attempts: null,
      spent: null,
      limits: null,
      profiles: [],
    };
    const stop = { stop: "p1", openedAt: at, position: "0", step: "build" };
    const saying = (times: number) => [
      { ...stop, causes: [{ ...cause, details: { kind: "operation", ...work, times } }] },
    ];
    expect(stopped.stops).toEqual(saying(6));
    const again = stops.stopForDefect(stopped, "0", { ...work, times: 7 }, momentOf("p2"));
    expect(again.stops).toEqual(saying(7));
  });

  test("the work that failed may be tried by who knows when; beside anything else, nobody does", () => {
    expect(isDue(stopped)).toBe(true);
    const others = ["attempts-exhausted", "reserve-exhausted", "internal-failure"] as const;
    expect(others.filter((code) => isDue(openWith(stopped, [code], "p2")))).toEqual([]);
  });

  test("the work got to an end: the stop is over, and what stopped it in the meantime is another one", () => {
    const outlive = (run: Run, position: Position = "0") =>
      stops.outliveDefect(run, position, "run-activity", momentOf("p2"));
    expect(outlive(stopped)).toMatchObject({ stops: [], resolvedStops: ["p1"] });
    const blocked = openWith(stopped, ["preparation-blocked"]);
    expect(outlive(blocked)).toMatchObject({
      stops: [{ stop: "p2", causes: [{ code: "preparation-blocked" }] }],
      resolvedStops: ["p1"],
    });
    const other = openWith(runWith(), ["internal-failure"]);
    expect(outlive(other)).toBe(other);
    expect(outlive(stopped, "1")).toBe(stopped);
  });
});

test.each([
  { kind: "quota", agent: "builder", queue: "q1", models: [] },
  { kind: "publication" },
] as const)("an activity that waits for something from outside is not due: $kind", (what) => {
  const run = runWith({ waiting: { since: at, ...what } });
  expect(isWaitingForAgent(run, run.occurrences[0]!)).toBe(false);
  expect(isWaitingForAgent(runWith(), last)).toBe(true);
});
