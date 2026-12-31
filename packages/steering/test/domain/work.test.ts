import { expect, test } from "vitest";
import {
  born,
  canceled,
  controlled,
  ended,
  interrupted,
  type Level,
  mergeSeen,
  owesLevel,
  type Restriction,
  resumed,
  runAsked,
  runOver,
  type Standing,
  type Work,
} from "../../src/domain/work/work.ts";

const at = (time: string) => `2026-12-26T${time}.000Z`;
const first = at("10:00:00");
const later = at("10:01:00");
const authorized: Standing = { withdrawal: null, isDeliveredElsewhere: false, isKnown: true };
const unread: Standing = { ...authorized, isKnown: false };
const withdrawn = (code: string): Standing => ({ ...authorized, withdrawal: { code, text: code } });
const deliveredElsewhere: Standing = { ...authorized, isDeliveredElsewhere: true };

const running = runAsked(born("github:1:7", 1), "r1");
type Step = (work: Work) => Work;
const interrupt: Step = (work) => interrupted(work, first);
const says =
  (standing: Standing, now = first): Step =>
  (work) =>
    controlled(work, standing, now);
const isMerged =
  (where: "undetermined" | "elsewhere"): Step =>
  (work) =>
    mergeSeen(work, where, first);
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
    [says({ ...withdrawn("label-removed"), isDeliveredElsewhere: true })],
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
    expect(isMerged(where)(ending)).toEqual({ ...ending, integration: where });

  expect(() => ended(ending)).toThrow("cannot end yet");
  expect(() => ended(running)).toThrow("cannot end yet");
  const over = ended(runOver(ending, "r1"));
  expect(over).toMatchObject({ status: "ended", outcome: { cause } });
  expect(() => ended(over)).toThrow("cannot end yet");
  for (const step of steps) expect(step(over)).toBe(over);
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
  expect(owesLevel(runOver(running, "r1"))).toBe(false);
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
  expect(() => runAsked(running, "r2")).toThrow("the run r2 cannot be the current one");
  const cause = { code: "one", text: "one" };
  const without = runOver(running, "r1");
  expect(() => runAsked(canceled(without, cause), "r2")).toThrow("cannot be the current one");
  expect(runAsked(without, "r2").currentRun).toEqual({
    run: "r2",
    level: "free",
    version: 0,
    confirmed: 0,
  });
  // The end of the one before, told again.
  const next = runAsked(without, "r2");
  expect(runOver(next, "r1")).toBe(next);
  // One that begins with something in the way does not go on either.
  expect(runAsked(interrupt(without), "r2").currentRun).toMatchObject({ level: "interrupted" });
});
