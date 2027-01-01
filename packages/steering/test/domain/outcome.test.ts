import { describe, expect, test } from "vitest";
import {
  awaitsReading,
  concluded,
  ended,
  type Look,
  looked,
  mergeSeen,
  notRegistered,
} from "../../src/domain/work/outcome.ts";
import { runEnded } from "../../src/domain/work/events.ts";
import {
  canceled,
  controlled,
  dueTo,
  paid,
  registered,
  registering,
  runAsked,
  runOver,
  type Standing,
  type Work,
} from "../../src/domain/work/work.ts";
import { asked, finished, newWork, over } from "../runs.ts";

const at = (time: string) => `2026-12-26T${time}.000Z`;
const now = at("10:00:00");
const byOperator = { code: "canceled-by-operator", text: "cancelado na Instalação" };
const closed = { code: "ticket-closed", text: "o Ticket foi fechado" };
const elsewhere = { code: "delivered-elsewhere", text: "o PR de w1 foi integrado" };
const unlabeled = { code: "label-removed", text: "a label foi retirada" };

const fresh = newWork("github:1:7");
const running = registered(runAsked(fresh, asked("r1")), "factory/41-u1");
const still = finished(running);
/** It answered that it is over, and its last event is still to come. */
const silent = runOver(running, "r1", over);

type Step = (work: Work) => Work;
const says =
  (change: Partial<Standing>): Step =>
  (work) =>
    controlled(work, { withdrawal: null, deliveredElsewhere: null, isKnown: true, ...change }, now);
const causes = {
  "ticket-closed": says({ withdrawal: closed }),
  "delivered-elsewhere": says({ deliveredElsewhere: elsewhere, withdrawal: unlabeled }),
  "ticket-closed, and another delivered": says({
    withdrawal: closed,
    deliveredElsewhere: elsewhere,
  }),
  "label-removed": says({ withdrawal: unlabeled }),
  "canceled-by-operator": (work) => canceled(work, byOperator),
  "canceled-by-operator, with the ticket closed": (work) =>
    canceled(says({ withdrawal: closed })(work), byOperator),
} satisfies Record<string, Step>;
type Cause = keyof typeof causes;
/** Why it is canceled in the end. */
const codeOf = (cause: Cause) =>
  cause.includes("another delivered") ? "delivered-elsewhere" : cause.split(",")[0];
/** Before anything is decided, somebody has to read the pull requests. */
const isHeld = (cause: Cause) => causes[cause](running).status === "active";

const answers = {
  // Of each one, what is recorded of the merge, and what the reading refuses to say.
  "no pull request": [null, null],
  open: [null, null],
  closed: [null, null],
  "integrated in the target": [{ pullRequest: 7, branch: null }, null],
  "integrated elsewhere": [{ pullRequest: 7, branch: "release/2.x" }, null],
  undetermined: [null, { kind: "undetermined" }],
  inconclusive: [null, { kind: "inconclusive" }],
  broken: [null, { reason: "it broke" }],
} as const satisfies Record<string, readonly [object | null, Look["refusal"]]>;
type Answer = keyof typeof answers;
const isSilent = (answer: Answer) => answers[answer][1] !== null;

const read = (work: Work, answer: Answer, isLast: boolean, instant = now): Work => {
  const [merge, refusal] = answers[answer];
  const known = merge ? mergeSeen(work, merge, instant) : work;
  return concluded(looked(known, { isLast, refusal }, instant), instant);
};
const situations = { "with a run": running, "with nothing going on": still };
type Situation = keyof typeof situations;

const all = Object.keys(causes).flatMap((cause) =>
  Object.keys(answers).flatMap((answer) =>
    Object.keys(situations).map(
      (situation) => [cause as Cause, answer as Answer, situation as Situation] as const,
    ),
  ),
);
/** What the Work is after the reading, or null when it stays as it was. */
function expectedOf(cause: Cause, answer: Answer, isOver: boolean): object | null {
  const status = isOver ? "ended" : "ending";
  const text = "o PR #7 foi integrado em `main`";
  if (answer === "integrated in the target")
    return { status, outcome: { kind: "delivered", cause: { code: "integrated", text } } };
  // Nothing is decided by what nobody knows, nor while somebody acts for it.
  if (isSilent(answer) || (!isOver && !isHeld(cause))) return null;
  const outcome = { kind: "canceled", cause: { code: codeOf(cause) } };
  return { status, outcome, closing: null, restrictions: [], failed: null };
}
describe("each cause, with each answer about the pull request", () => {
  test.for(all)("%s, %s, %s", ([cause, answer, situation]) => {
    const work = causes[cause](situations[situation]);
    const isOver = situation === "with nothing going on";
    // With a run, the ones that are decided at once wait for its end before the reading.
    expect(awaitsReading(work)).toBe(isOver || isHeld(cause));
    const next = read(work, answer, isOver);
    const { status, outcome } = work;
    expect(next).toMatchObject(expectedOf(cause, answer, isOver) ?? { status, outcome });
    const isTriedAgain = isSilent(answer) && awaitsReading(work);
    const again = { step: "integration", failures: 1, retryAt: at("10:02:00") };
    expect(next.failed ?? {}).toMatchObject(isTriedAgain ? again : {});
    expect(next.failed === null).toBe(!isTriedAgain);
    // Who ends does not act any more.
    const level = next.status === "active" ? "suspended" : "ended";
    expect(next.currentRun?.level ?? level).toBe(level);
  });
});

/** The instant of each reading in a row that says nothing, until the Work ends. */
function silentReadings(begin: Work, kinds: readonly Answer[]) {
  const instants: string[] = [];
  let work = begin;
  let instant = now;
  for (const kind of kinds) {
    if (work.status === "ended") break;
    instants.push(instant);
    work = read(work, kind, true, instant);
    instant = work.failed?.retryAt ?? instant;
  }
  return { work, instants };
}

test.for<[string, readonly Answer[]]>([
  ["always undetermined", Array<Answer>(9).fill("undetermined")],
  ["always without a reading", Array<Answer>(9).fill("broken")],
  ["a little of each", ["inconclusive", "undetermined", "broken", "undetermined", "inconclusive"]],
])(
  "a canceled Work ends in the fifth reading in a row that says nothing, half an hour after the first: %s",
  ([, kinds]) => {
    const { work, instants } = silentReadings(canceled(still, byOperator), kinds);
    expect(instants).toEqual(["10:00:00", "10:02:00", "10:06:00", "10:14:00", "10:29:00"].map(at));
    expect(work).toMatchObject({
      status: "ended",
      endedAt: at("10:29:00"),
      outcome: { kind: "canceled", cause: byOperator },
      shown: { code: "canceled" },
      failed: null,
    });
  },
);

test("a Work that nobody canceled waits for as long as it takes, and a person ends the wait", () => {
  const held = causes["ticket-closed"](still);
  const { work, instants } = silentReadings(held, Array<Answer>(9).fill("undetermined"));
  expect(instants.slice(4)).toEqual(
    ["10:29:00", "10:44:00", "10:59:00", "11:14:00", "11:29:00"].map(at),
  );
  expect(work).toMatchObject({ status: "active", outcome: null });
  // The ones of before do not count: the first one after the cancellation goes out at once.
  const given = canceled(work, byOperator);
  expect(given.failed).toBeNull();
  expect(silentReadings(given, Array<Answer>(9).fill("undetermined")).instants).toHaveLength(5);
});

test("nothing ends before each run said what became of the work of its agent", () => {
  const ending = canceled(silent, byOperator);
  expect(awaitsReading(ending)).toBe(false);
  expect(concluded(ending, now)).toBe(ending);
  const held = causes["ticket-closed"](silent);
  expect(read(held, "open", true)).toMatchObject({ status: "ending" });
  const retained = {
    allocation: "allocation of r1",
    episode: "e1",
    cause: { code: "sandbox-silent", text: "one" },
  };
  // What is known to be at risk does not hold the end either.
  const told = runEnded(ending, { run: "r1", number: 3 }, over, { retained });
  expect(read(told, "open", true)).toMatchObject({ status: "ended" });
});

test("what was read while an agent still worked does not end it: the last reading is of after that", () => {
  const held = causes["ticket-closed"](running);
  // The run ended while GitHub answered.
  const next = read(finished(held), "open", false);
  expect(next).toMatchObject({ status: "ending", outcome: { cause: closed } });
  expect(awaitsReading(next)).toBe(true);
  expect(read(next, "integrated in the target", true)).toMatchObject({
    status: "ended",
    outcome: { kind: "delivered" },
  });
});

test("a Work is delivered from any situation, once, and it never goes back", () => {
  const canceledAndEnded = ended(canceled(still, byOperator), now);
  const later = at("11:00:00");
  const merge = { pullRequest: 7, branch: null };
  const late = mergeSeen(canceledAndEnded, merge, later);
  expect(late).toMatchObject({
    status: "ended",
    endedAt: now,
    outcome: { kind: "delivered" },
    shown: { code: "delivered", since: later },
  });
  // The ticket did not hear yet that it was canceled, and never does.
  expect(late.debts.queue.filter(({ to }) => to === "ticket")).toEqual([
    { to: "ticket", kind: "outcome", number: late.debts.last },
  ]);
  const active = mergeSeen(running, merge, now);
  expect(active).toMatchObject({
    status: "ending",
    outcome: { kind: "delivered" },
    restrictions: [],
    currentRun: { level: "ended" },
  });
  for (const work of [late, active]) {
    expect(mergeSeen(work, merge, later)).toBe(work);
    expect(mergeSeen(work, { pullRequest: 7, branch: "x" }, later)).toBe(work);
    expect(canceled(work, byOperator)).toBe(work);
    expect(looked(work, { isLast: true, refusal: null }, later)).toBe(work);
  }
  expect(awaitsReading(active)).toBe(false);
  expect(concluded(finished(active), now).status).toBe("ended");
});

test("merged into another branch, or nobody knows where, an ended Work stays canceled", () => {
  const last = ended(canceled(still, byOperator), now);
  const strayed = mergeSeen(last, { pullRequest: 7, branch: "release/2.x" }, now);
  expect(strayed).toEqual({ ...last, integration: { pullRequest: 7, branch: "release/2.x" } });
});

test("a Work that Engineering may have, or not, ends only after it says", () => {
  const given = canceled(registering(fresh), byOperator);
  const asks = concluded(given, now);
  expect(dueTo(asks, "engineering")).toMatchObject({ kind: "registration" });
  expect(concluded(asks, now)).toBe(asks);
  const without = concluded(notRegistered(asks), now);
  expect(without.status).toBe("ended");
  expect(dueTo(without, "engineering")).toBeUndefined();

  const there = registered(asks, "factory/41-u1");
  expect(dueTo(there, "engineering")).toBeUndefined();
  expect(notRegistered(there)).toBe(there);
  const last = read(there, "no pull request", true);
  expect(dueTo(last, "engineering")).toMatchObject({ kind: "unit-ended", endedAt: now });
  // A Work that it never heard of has nothing there to read.
  expect(concluded(canceled(fresh, byOperator), now).status).toBe("ended");
});

test("the ticket is closed while nobody knows whether Engineering has the unit: it is asked before the Work ends", () => {
  const held = causes["ticket-closed"](registering(fresh));
  const next = read(held, "no pull request", true);
  expect(next).toMatchObject({ status: "ending", outcome: { cause: closed } });
  expect(dueTo(next, "engineering")).toMatchObject({ kind: "registration" });
  expect(concluded(notRegistered(next), now).status).toBe("ended");
});

test("with the outcome, nothing else that the ticket was owed matters", () => {
  expect(dueTo(still, "ticket")).toMatchObject({ kind: "run-over" });
  const last = ended(canceled(still, byOperator), now);
  const due = dueTo(last, "ticket")!;
  expect(due).toMatchObject({ kind: "outcome" });
  expect(dueTo(paid(last, due), "ticket")).toBeUndefined();
});
