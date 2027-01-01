import { expect, test } from "vitest";
import { ended, mergeSeen } from "../../src/domain/work/outcome.ts";
import {
  canceled,
  controlled,
  dueTo,
  interrupted,
  type Level,
  owing,
  paid,
  registered,
  reserved,
  type Restriction,
  resumed,
  runAsked,
  runOver,
  showing,
  spentOf,
  type Standing,
  type Work,
} from "../../src/domain/work/work.ts";
import { asked, finished, newWork, over, spent } from "../runs.ts";

const at = (time: string) => `2026-12-26T${time}.000Z`;
const first = at("10:00:00");
const later = at("10:01:00");
const authorized: Standing = { withdrawal: null, deliveredElsewhere: null, isKnown: true };
const unread: Standing = { ...authorized, isKnown: false };
const withdrawn = (code: string): Standing => ({ ...authorized, withdrawal: { code, text: code } });
const elsewhere = { code: "delivered-elsewhere", text: "one" };
const deliveredElsewhere: Standing = { ...authorized, deliveredElsewhere: elsewhere };

const merges = {
  undetermined: "undetermined",
  target: { pullRequest: 7, branch: null },
  elsewhere: { pullRequest: 7, branch: "release/2.x" },
} as const;

const running = runAsked(newWork("github:1:7"), asked("r1"));
type Step = (work: Work) => Work;
const interrupt: Step = (work) => interrupted(work, first);
const says =
  (standing: Standing, now = first): Step =>
  (work) =>
    controlled(work, standing, now);
const isMerged =
  (where: keyof typeof merges): Step =>
  (work) =>
    mergeSeen(work, merges[where], first);
const after = (steps: readonly Step[], work = running) =>
  steps.reduce((current, step) => step(current), work);
const codesOf = ({ restrictions }: Work) => restrictions.map(({ code }) => code);

type Code = Restriction["code"];
test.for<[string, readonly Step[], readonly Code[], Level]>([
  ["nothing", [], [], "free"],
  ["a person", [interrupt], ["interrupted"], "interrupted"],
  ["a ticket without a reading", [says(unread)], ["authorization-inconclusive"], "suspended"],
  ["a closed ticket", [says(withdrawn("ticket-closed"))], ["checking-integration"], "suspended"],
  ["another cycle delivered", [says(deliveredElsewhere)], ["checking-integration"], "suspended"],
  [
    "another cycle delivered, and without the label",
    [says({ ...withdrawn("label-removed"), deliveredElsewhere: elsewhere })],
    ["checking-integration"],
    "suspended",
  ],
  ["merged, nobody knows where", [isMerged("undetermined")], ["checking-integration"], "suspended"],
  ["merged elsewhere", [isMerged("elsewhere")], [], "ended"],

  [
    "a person, and a ticket without a reading",
    [interrupt, says(unread)],
    ["interrupted", "authorization-inconclusive"],
    "interrupted",
  ],
  [
    "a ticket without a reading, and a person",
    [says(unread), interrupt],
    ["authorization-inconclusive", "interrupted"],
    "interrupted",
  ],
  [
    "the person goes on, and the ticket has no reading",
    [interrupt, says(unread), resumed],
    ["authorization-inconclusive"],
    "suspended",
  ],
  [
    "the ticket is read, and the person did not go on",
    [interrupt, says(unread), says(authorized)],
    ["interrupted"],
    "interrupted",
  ],
  [
    "nobody knows where it was merged, and the ticket is read again",
    [isMerged("undetermined"), says(unread), says(authorized)],
    ["checking-integration"],
    "suspended",
  ],
  [
    "a person, and nobody knows where it was merged",
    [isMerged("undetermined"), interrupt],
    ["checking-integration", "interrupted"],
    "interrupted",
  ],
  ["the ticket is read again", [says(unread), says(authorized)], [], "free"],
  ["the person goes on", [interrupt, resumed], [], "free"],
  ["a person, and merged elsewhere", [interrupt, isMerged("elsewhere")], ["interrupted"], "ended"],
  [
    "it was known where only later",
    [isMerged("undetermined"), isMerged("elsewhere"), says(authorized)],
    [],
    "ended",
  ],
  // It was merged once.
  ["it was known where", [isMerged("elsewhere"), isMerged("undetermined")], [], "ended"],
])("what holds a Work: %s", ([, steps, codes, level]) => {
  const work = after(steps);
  expect(codesOf(work)).toEqual(codes);
  expect(work).toMatchObject({ status: "active", outcome: null, currentRun: { level } });
});

test.for(["label-removed", "out-of-source", "has-sub-issues"])(
  "a ticket with %s cancels the Work at once, whatever holds it",
  (code) => {
    const cause = { code, text: code };
    const work = after([interrupt, says(unread), says(withdrawn(code))]);
    expect(work).toMatchObject({
      status: "ending",
      restrictions: [],
      outcome: { kind: "canceled", cause },
      currentRun: { level: "ended" },
    });
  },
);

test("a canceled Work never goes back, and keeps its first cause", () => {
  const cause = { code: "one", text: "one" };
  const ending = canceled(running, cause);
  const steps: readonly Step[] = [
    interrupt,
    resumed,
    says(authorized),
    says(unread),
    says(withdrawn("ticket-closed")),
    (work) => canceled(work, { code: "other", text: "other" }),
  ];
  for (const step of steps) expect(step(ending)).toBe(ending);
  // What is learned of the merge is kept, and holds nothing.
  for (const where of ["undetermined", "elsewhere"] as const)
    expect(isMerged(where)(ending)).toEqual({ ...ending, integration: merges[where] });

  expect(() => ended(ending, later)).toThrow("cannot end yet");
  expect(() => ended(running, later)).toThrow("cannot end yet");
  // Nobody said what became of the work of its agent.
  expect(() => ended(runOver(ending, "r1", over), later)).toThrow("cannot end yet");
  const last = ended(finished(ending), later);
  expect(last).toMatchObject({ status: "ended", outcome: { cause } });
  expect(() => ended(last, later)).toThrow("cannot end yet");
  for (const step of steps) expect(step(last)).toBe(last);
});

test("nobody evaluates a Work that ended: what could not be read of it does not matter any more", () => {
  const work = finished(canceled(running, { code: "one", text: "one" }));
  expect(ended({ ...work, unreadSince: first }, later).unreadSince).toBeNull();
});

test("a restriction keeps the instant when it began, and the same facts change nothing", () => {
  const held = after([says(unread), interrupt]);
  for (const step of [says(unread, later), (work: Work) => interrupted(work, later)])
    expect(step(held)).toBe(held);
  expect(held.restrictions.map(({ since }) => since)).toEqual([first, first]);
  const again = after([says(authorized), says(unread, later)], held);
  expect(again.restrictions.find(({ code }) => code !== "interrupted")!.since).toBe(later);
  expect(says(authorized)(running)).toBe(running);
});

test("each change of the level has the next version, and is owed until Execution has it", () => {
  const owesLevel = (work: Work) => dueTo(work, "execution")?.kind === "level";
  expect(owesLevel(runOver(after([interrupt]), "r1", over))).toBe(false);
  expect(owesLevel(running)).toBe(false);
  const versions = [says(unread), says(authorized), interrupt].reduce(
    (all, step) => [...all, step(all.at(-1)!)],
    [running],
  );
  expect(versions.map(({ currentRun }) => [currentRun!.version, currentRun!.level])).toEqual([
    [0, "free"],
    [1, "suspended"],
    [2, "free"],
    [3, "interrupted"],
  ]);
  const last = versions.at(-1)!;
  expect(owesLevel(last)).toBe(true);
  expect(owesLevel({ ...last, currentRun: { ...last.currentRun!, confirmed: 3 } })).toBe(false);
  // The second restriction does not change what the run may do.
  expect(says(unread)(last).currentRun).toBe(last.currentRun);
});

test("a run is the current one alone, and only of an active Work", () => {
  expect(() => runAsked(running, asked("r2"))).toThrow("the run r2 cannot be the current one");
  const cause = { code: "one", text: "one" };
  const without = runOver(running, "r1", over);
  expect(() => runAsked(canceled(without, cause), asked("r2"))).toThrow(
    "cannot be the current one",
  );
  const next = runAsked(without, asked("r2"));
  expect(next.currentRun).toMatchObject({
    run: "r2",
    level: "free",
    version: 0,
    confirmed: 0,
    reserve: { version: 1, confirmed: 1, minutes: 240, costMicroUsd: 30_000_000 },
  });
  // The end of the one before, told again.
  expect(runOver(next, "r1", over)).toBe(next);
  expect(() => runOver(next, "r3", over)).toThrow("the run r3 was never asked for");
  // One that begins with something in the way does not go on either.
  expect(runAsked(interrupt(without), asked("r2")).currentRun).toMatchObject({
    level: "interrupted",
  });
});

test("who got what it asked for a slot for, or lost the run that did, asks for nothing until it is evaluated", () => {
  const fresh = newWork("github:1:7");
  expect(runAsked({ ...fresh, seeks: "run" }, asked("r1")).seeks).toBeNull();
  expect(runOver({ ...running, seeks: "environment" }, "r1", over).seeks).toBeNull();
});

test("the spent of each run that is over counts once", () => {
  expect(spentOf(running)).toEqual({ seconds: 0, costMicroUsd: 0, unknownMessages: 0 });
  const next = runAsked(runOver(running, "r1", over), asked("r2"));
  expect(spentOf(next)).toEqual(spent);
  expect(spentOf(runOver(runOver(next, "r1", over), "r2", over))).toEqual({
    seconds: 10_800,
    costMicroUsd: 6_400_000,
    unknownMessages: 2,
  });
});

test("what the comment of the pull request says is owed once, as it is now, and before the end of the unit", () => {
  const work = newWork("github:1:7");
  expect(showing(work, "one")).toBe(work);
  const one = showing(registered(work, "b"), "one");
  expect(showing(one, "one")).toBe(one);
  const last = showing(ended(canceled(one, elsewhere), first), "two");
  expect(last.block).toBe("two");
  expect(last.debts.queue.filter(({ to }) => to === "engineering")).toMatchObject([
    { kind: "block", number: 4 },
    { kind: "unit-ended" },
  ]);
});

test("a reserve is owed in the next version, only of the current run", () => {
  const balance = { minutes: 0, costMicroUsd: 1 };
  const more = reserved(reserved(running, { minutes: 1, costMicroUsd: 0 }), balance);
  expect(dueTo(more, "execution")).toMatchObject({ kind: "reserve", version: 3, ...balance });
  const without = runOver(more, "r1", over);
  expect(dueTo(without, "execution")).toBeUndefined();
  expect(reserved(without, balance)).toBe(without);
});

test("whatever else is owed to Execution, the level goes out first", () => {
  const work = owing(reserved(running, { minutes: 1, costMicroUsd: 1 }), {
    to: "execution",
    kind: "check-again",
    run: "r1",
    stop: "p1",
    act: "act1",
  });
  const kinds: string[] = [];
  let left = interrupt(work);
  for (;;) {
    const due = dueTo(left, "execution");
    if (due === undefined) break;
    kinds.push(due.kind);
    left = paid(left, due);
    // Told twice, it is paid once.
    expect(paid(left, due)).toEqual(left);
  }
  expect(kinds).toEqual(["level", "reserve", "check-again"]);
});

test("what took the place of the one that was paid, or is of another run, is still owed", () => {
  const before = interrupt(running);
  const due = dueTo(before, "execution")!;
  expect(dueTo(paid(resumed(before), due), "execution")).toMatchObject({ version: 2 });
  const next = runAsked(runOver(before, "r1", over), asked("r2"));
  expect(paid(next, due)).toBe(next);

  const first = reserved(running, { minutes: 1, costMicroUsd: 1 });
  const second = reserved(first, { minutes: 2, costMicroUsd: 2 });
  const told = paid(second, dueTo(first, "execution")!);
  expect(dueTo(told, "execution")).toMatchObject({ kind: "reserve", version: 3, minutes: 2 });
});

test("Execution hears of the end of the unit only after Engineering, and nobody does of one that was never registered", () => {
  const ending = canceled(finished(running), { code: "one", text: "one" });
  const others = ({ debts }: Work) => debts.queue.filter(({ kind }) => kind === "unit-ended");
  expect(others(ended(ending, later))).toEqual([]);
  const last = ended(registered(ending, "b"), later);
  expect(others(last)).toMatchObject([{ to: "engineering", kind: "unit-ended", endedAt: later }]);
  const due = dueTo(last, "engineering")!;
  const told = paid(last, due);
  expect(others(told)).toMatchObject([{ to: "execution", kind: "unit-ended", endedAt: later }]);
  expect(paid(told, due)).toBe(told);
  expect(others(paid(told, dueTo(told, "execution")!))).toEqual([]);
});
