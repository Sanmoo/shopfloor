import { sampleStop } from "@factory/execution/api-test/run-events";
import { expect, test } from "vitest";
import {
  balanceOf,
  isLimitReached,
  limited,
  type Notice,
  slotFor,
  totalSpent,
} from "../../src/domain/work/due.ts";
import { evaluated } from "../../src/domain/work/evaluation.ts";
import { environmentNeeded, runEnded, stopOpened } from "../../src/domain/work/events.ts";
import {
  canceled,
  dueTo,
  interrupted,
  runAsked,
  runOver,
  type Work,
} from "../../src/domain/work/work.ts";
import { mergeSeen } from "../../src/domain/work/outcome.ts";
import { asked, newWork, nothingFound } from "../runs.ts";

const now = "2026-12-26T10:00:00.000Z";
const cause = { code: "one", text: "one" };
const spent = (minutes: number, seconds: number, dollars: number, unknownMessages = 0) => ({
  seconds: minutes * 60 + seconds,
  costMicroUsd: Math.round(dollars * 1_000_000),
  unknownMessages,
});
const fresh = newWork("github:1:7");
/** After a run that is over, and did not do what was asked. */
const after = (all: ReturnType<typeof spent>, work = fresh) =>
  runOver(runAsked(work, asked("r0")), "r0", { outcome: "ended", spent: all });
/** Execution says how much the current run spent until now. */
const going = (work: Work, all: ReturnType<typeof spent>) => {
  const run = { spent: all, occurrences: [], stops: [], native: [] };
  return evaluated(work, { ...nothingFound, run }, { notices: [], now });
};

test.for<[string, ReturnType<typeof spent>, minutes: number, dollars: number, isEnough: boolean]>([
  ["the example", spent(95, 40, 22.315), 144, 7.68, true],
  ["nothing", spent(0, 0, 0), 240, 30, true],
  ["a second", spent(0, 1, 0), 239, 30, true],
  ["less than a cent", spent(0, 0, 0.000001), 240, 29.99, true],
  ["all but a minute and a cent", spent(239, 0, 29.99), 1, 0.01, true],
  ["a second more than that", spent(239, 1, 29.99), 0, 0.01, false],
  ["a thousandth of a cent more than that", spent(239, 0, 29.990001), 1, 0, false],
  ["everything", spent(240, 0, 30), 0, 0, false],
  ["more time than there was", spent(240, 30, 1), -1, 29, false],
  ["more money than there was", spent(1, 0, 30.001), 239, -0.01, false],
])("what is left of 240 minutes and 30 dollars after %s", ([, all, minutes, dollars, isEnough]) => {
  const balance = { minutes, costMicroUsd: Math.round(dollars * 1_000_000) };
  const work = after(all);
  expect(balanceOf(work)).toEqual(balance);
  expect(isLimitReached(work)).toBe(!isEnough);
  expect(slotFor(work, [])).toBe(isEnough ? "run" : null);

  // What the current run spends counts too, and it does not stop because of the whole: it has its reserve.
  const current = going(runAsked(fresh, asked("r1")), all);
  expect(balanceOf(current)).toEqual(balance);
  expect(isLimitReached(current)).toBe(false);
});

test("what was spent only grows, also when the run is over between two readings, and unknown costs are only counted", () => {
  const first = after(spent(10, 0, 1, 1));
  const running = runAsked(first, asked("r1"));
  expect(totalSpent(running)).toEqual(spent(10, 0, 1, 1));
  const read = going(running, spent(20, 0, 2, 3));
  expect(totalSpent(read)).toEqual(spent(30, 0, 3, 4));
  const over = runOver(read, "r1", { outcome: "ended", spent: spent(25, 0, 2.5, 3) });
  expect(totalSpent(over)).toEqual(spent(35, 0, 3.5, 4));
  // The reading that was on its way is of a run that is over: it does not count twice.
  expect(totalSpent(going(over, spent(20, 0, 2, 3)))).toEqual(spent(35, 0, 3.5, 4));
  expect(balanceOf(over)).toEqual({ minutes: 205, costMicroUsd: 26_500_000 });
});

test("a run stopped by the reserve reached the limit, and a Work that only waits for the review did not", () => {
  const running = runAsked(fresh, asked("r1"));
  const stopped = (code: "reserve-exhausted" | "time-exhausted") =>
    stopOpened(running, { run: "r1", number: 1 }, sampleStop(code));
  expect(isLimitReached(stopped("reserve-exhausted"))).toBe(true);
  expect(isLimitReached(stopped("time-exhausted"))).toBe(false);
  const [time, reserve] = [sampleStop("time-exhausted"), sampleStop("reserve-exhausted")];
  const both = { ...time, causes: [...time.causes, ...reserve.causes] };
  expect(isLimitReached(stopOpened(running, { run: "r1", number: 1 }, both))).toBe(true);
  const all = spent(240, 0, 30);
  expect(isLimitReached(runOver(running, "r1", { outcome: "concluded", spent: all }))).toBe(false);
});

test("another limit is the reserve of the current run, less what the ones before it spent, and never less than zero", () => {
  const work = going(runAsked(after(spent(95, 40, 22.315)), asked("r1")), spent(30, 0, 1));
  const fix = (minutes: number, dollars: number, from = work) =>
    limited(from, { minutes, costMicroUsd: dollars * 1_000_000 });
  expect(dueTo(fix(300, 30), "execution")).toMatchObject({
    kind: "reserve",
    version: 2,
    minutes: 204,
    costMicroUsd: 7_680_000,
  });
  expect(dueTo(fix(60, 1), "execution")).toMatchObject({ minutes: 0, costMicroUsd: 0 });
  // The same numbers are not another version.
  const again = fix(300, 30, fix(300, 30));
  expect(again.currentRun!.reserve.version).toBe(2);
  // Only one of them may change, and the limit does also when the reserve stays at zero.
  expect(fix(301, 30, again).currentRun!.reserve).toMatchObject({ version: 3, minutes: 205 });
  expect(fix(300, 31, again).currentRun!.reserve).toMatchObject({
    version: 3,
    costMicroUsd: 8_680_000,
  });
  expect(fix(50, 1, fix(60, 1))).toMatchObject({
    limits: { minutes: 50 },
    currentRun: { reserve: { version: 2 } },
  });
  expect(fix(300, 30, after(spent(1, 0, 0)))).toMatchObject({
    limits: { minutes: 300, costMicroUsd: 30_000_000 },
    currentRun: null,
  });
});

const running = runAsked(fresh, asked("r1"));
const needing = environmentNeeded(running, { run: "r1", number: 1 }, "need-1");
const notice: Notice = { notice: "a1", code: "work-limit", who: "ticket", openedAt: now };
test.for<[string, Work, readonly Notice[], Work["seeks"]]>([
  ["a run is due", fresh, [], "run"],
  ["the current run asks for an environment", needing, [], "environment"],
  ["the current run has what it needs", running, [], null],
  ["a notice only tells something", fresh, [{ ...notice, notice: null }], "run"],
  ["a notice waits for a command", fresh, [notice], null],
  ["the same, with an environment to ask for", needing, [notice], null],
  ["a restriction", interrupted(fresh, now), [], null],
  ["the same, with an environment to ask for", interrupted(needing, now), [], null],
  ["it is being canceled", canceled(fresh, cause), [], null],
  ["the same, with an environment to ask for", canceled(needing, cause), [], null],
  ["it was merged", mergeSeen(fresh, { pullRequest: 7, branch: null }, now), [], null],
  [
    "the same, with an environment to ask for",
    mergeSeen(needing, { pullRequest: 7, branch: "x" }, now),
    [],
    null,
  ],
  [
    "it did what was asked",
    runEnded(
      running,
      { run: "r1", number: 1 },
      { outcome: "concluded", spent: spent(1, 0, 1) },
      {},
    ),
    [],
    null,
  ],
])("what a Work asks for a slot for: %s", ([, work, notices, seeks]) => {
  expect(slotFor(work, notices)).toBe(seeks);
});
