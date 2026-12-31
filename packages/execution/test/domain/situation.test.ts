import { describe, expect, test } from "vitest";
import type { OccurrenceState } from "../../src/api/run-situation.ts";
import type { Restriction } from "../../src/domain/recording.ts";
import type { Judgement, Occurrence, Run } from "../../src/domain/run.ts";
import { dateStates, delayOf, stateOf, stateOfRun } from "../../src/domain/situation.ts";
import { finished } from "../finished.ts";
import { invocation, occurrence, publication, resultWith, sandbox } from "../invocation.ts";
import { started } from "../started.ts";
import { stopFor } from "../stops.ts";

const at = "2026-12-30T10:05:00.000Z";
const free: Restriction = { start: false, finish: false };
const stopping: Restriction = { start: true, finish: true };
const level = (name: Run["level"]["level"]): Partial<Run> => ({
  level: { version: 1, level: name },
});
const over = invocation({
  end: { at, cause: "level" },
  goneAt: at,
  endedAt: at,
  commands: "stopped",
});
const delivery = (judgement: Judgement | null) => ({
  delivery: { number: 1, output: {}, judgement },
});
const publishing = (phase: "due" | "asked" | "answered" | "applied"): Partial<Occurrence> => ({
  publication: publication({ phase }),
});
const slot = { reason: { code: "no-allocation", text: "Espera uma Vaga." }, since: at };
const quota = { kind: "quota", since: at, agent: "builder", queue: "q1", models: [] } as const;
const runWith = (change: Partial<Occurrence>, run: Partial<Run> = {}): Run => ({
  ...started,
  occurrences: [occurrence(change)],
  ...run,
});
const stopped = (run: Run) => stopFor(run, ["failed"], { now: at, newId: () => "s1" });

/** An activity whose attempt is open, and the state of the run. `reason`: the code of its delay. */
type Case = readonly [
  name: string,
  run: Run,
  state: OccurrenceState,
  reason?: string,
  restriction?: Restriction,
];
const cases: readonly Case[] = [
  ["it did not begin, and nobody said why yet", runWith({ isAttemptOpen: false }), "due"],
  ["it waits for a slot", runWith({ delay: slot }), "due", "no-allocation"],
  ["it is being prepared", runWith({}), "in-progress"],
  [
    "its agent is there",
    runWith({}, { ...level("ended"), invocations: [invocation()] }),
    "in-progress",
  ],
  [
    "its agent is gone, and its conversation was not kept yet",
    runWith({}, { ...level("ended"), invocations: [invocation({ goneAt: at })] }),
    "in-progress",
  ],
  ["its agent is there, and it stops", stopped(runWith({}, { invocations: [over] })), "stopped"],
  [
    "the whole run stops",
    stopFor(runWith({}), ["reserve-exhausted"], { now: at, newId: () => "s1" }),
    "stopped",
  ],
  [
    "the agent of another one is there",
    runWith({ delay: slot }, { invocations: [invocation({ position: "2" })] }),
    "due",
    "no-allocation",
  ],
  ["it waits for quota", runWith({ waiting: quota }), "waiting"],
  ["a limit ends while it waits", stopped(runWith({ waiting: quota })), "stopped"],
  ["it is interrupted", runWith({}, level("interrupted")), "due", "level"],
  ["it is suspended", runWith({}, level("suspended")), "due", "level"],
  ["the Installation stops", runWith({}), "due", "operating-condition", stopping],
  [
    "its result waits to be accepted, suspended",
    runWith(delivery(null), level("suspended")),
    "in-progress",
  ],
  ["the same, interrupted", runWith(delivery(null), level("interrupted")), "due", "level"],
  ["the same, in a stop", runWith(delivery(null)), "due", "operating-condition", stopping],
  [
    "its sandbox is gone, and was not left yet",
    runWith({ isAttemptOpen: false }, { sandbox: sandbox({ isLost: true }) }),
    "due",
    "earlier-sandbox-ending",
  ],
  [
    "its result does not need the sandbox that is gone",
    runWith(delivery(null), { sandbox: sandbox({ isLost: true }) }),
    "in-progress",
  ],
  ["to publish waits for nothing", runWith(publishing("due")), "in-progress"],
  ["the same, interrupted", runWith(publishing("due"), level("interrupted")), "due", "level"],
  ["it is being published", runWith(publishing("applied"), level("interrupted")), "in-progress"],
  [
    "nobody knows whether the request arrived",
    runWith(publishing("asked"), level("suspended")),
    "in-progress",
  ],
  [
    "who publishes answered, suspended",
    runWith(publishing("answered"), level("suspended")),
    "in-progress",
  ],
  ["the same, interrupted", runWith(publishing("answered"), level("interrupted")), "due", "level"],
  [
    "to publish uses no sandbox",
    runWith(publishing("due"), { sandbox: sandbox({ isLost: true }) }),
    "in-progress",
  ],
  ["it has its result", stopped(runWith({ result: resultWith(true) })), "done"],
  ["the end was asked for", runWith({ waiting: quota }, level("ended")), "superseded"],
  ["the run is over", finished(stopped(runWith({ delay: slot })), "ended"), "superseded"],
];

test.each(cases.map((each) => [each[0], each] as const))("%s", (_name, each) => {
  const [, run, state, reason, restriction = free] = each;
  const [activity] = run.occurrences as readonly [Occurrence];
  // Nobody asks why of the others.
  const delay = state === "due" ? delayOf(run, activity, restriction) : null;
  expect([stateOf(run, activity, restriction), delay?.reason.code]).toEqual([state, reason]);
});

test("a run that only has to end is not over yet", () => {
  const states = [started, { ...started, ...level("ended") }, finished(started, "concluded")];
  expect(states.map(stateOfRun)).toEqual(["open", "ending", "concluded"]);
});

describe("since when an activity is as it is", () => {
  const known = runWith({ delay: slot });
  const now = () => at;
  const sinceOf = (run: Run) => run.occurrences.map(({ since }) => since);
  const [first] = sinceOf(known);

  test("the instant goes with the state", () => {
    expect(sinceOf(dateStates(stopped(known), known, free, now))).toEqual([at]);
    // The Installation holds it, and nothing of the record says it.
    expect(sinceOf(dateStates(runWith({}), known, stopping, now))).toEqual([first]);
  });

  test("why it does not go on, when nothing recorded it, is as old as its state", () => {
    const run = runWith({ since: at });
    const [held] = run.occurrences as readonly [Occurrence];
    const isLeft = { sandbox: sandbox({ isLost: true }) };
    for (const change of [level("suspended"), isLeft])
      expect(delayOf({ ...run, ...change }, held, free)).toMatchObject({ since: at });
  });

  test("only the one that changed is dated", () => {
    const two = { ...known, occurrences: [...known.occurrences, occurrence({ position: "2" })] };
    expect(sinceOf(dateStates(stopped(two), two, free, now))).toEqual([at, first]);
  });

  test("a change that does not touch it leaves the run as it was", () => {
    const spent = runWith({ delay: { ...slot, reason: { ...slot.reason, code: "other" } } });
    expect(dateStates(spent, known, free, now)).toBe(spent);
  });

  test("a new one began to be due when it came", () => {
    const next = { ...known, occurrences: [...known.occurrences, occurrence({ position: "2" })] };
    expect(dateStates(next, known, free, now)).toBe(next);
  });
});
