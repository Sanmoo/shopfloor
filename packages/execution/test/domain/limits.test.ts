import { describe, expect, test } from "vitest";
import {
  balancesOf,
  limitReached,
  requireEndAtLimits,
  secondsLeft,
} from "../../src/domain/limits.ts";
import type { Occurrence, Run } from "../../src/domain/run.ts";
import { invocation, occurrence, working } from "../invocation.ts";
import { started } from "../started.ts";

/** 90 minutes and US$ 12.50 for the activity; 180 minutes and US$ 20 for the run. */
const spending = (
  { seconds = 0, costMicroUsd = 0 }: { seconds?: number; costMicroUsd?: number },
  change: Partial<Run> = {},
): Run => ({
  ...working(started),
  occurrences: [occurrence({ spent: { seconds, costMicroUsd, unknownMessages: 0 } })],
  ...change,
});
/** What another activity of the run spent before. */
const before = (spent: Partial<Occurrence["spent"]>): Occurrence =>
  occurrence({
    position: "1",
    spent: { seconds: 0, costMicroUsd: 0, unknownMessages: 0, ...spent },
  });
const reserve = (minutes: number, costMicroUsd: number) => ({
  reserve: { version: 2, minutes, costMicroUsd },
});
const judge = (run: Run, change: Partial<Parameters<typeof limitReached>[2]> = {}) =>
  limitReached(run, "0", { unrecordedSeconds: 0, judgesCost: true, ...change });

describe("the balance: with one less it goes on, and at the limit and after it, no more", () => {
  test.each([
    ["occurrence-time", [5399, 5400, 5401], (seconds: number) => spending({ seconds })],
    [
      "occurrence-cost",
      [12_499_999, 12_500_000, 12_500_001],
      (costMicroUsd: number) => spending({ costMicroUsd }),
    ],
    [
      "reserve-time",
      [599, 600, 601],
      (seconds: number) => spending({ seconds }, reserve(10, 20_000_000)),
    ],
    [
      "reserve-cost",
      [4999, 5000, 5001],
      (costMicroUsd: number) => spending({ costMicroUsd }, reserve(180, 5000)),
    ],
  ] as const)("%s", (cause, [less, same, more], spend) => {
    expect([less, same, more].map((spent) => judge(spend(spent)))).toEqual([null, cause, cause]);
    expect(balancesOf(spend(more), "0")[cause]).toBe(-1);
  });
});

test("the time that no mark recorded counts too", () => {
  const run = spending({ seconds: 5000 });
  expect(judge(run, { unrecordedSeconds: 399.9 })).toBeNull();
  expect(judge(run, { unrecordedSeconds: 400 })).toBe("occurrence-time");
});

test("the reserve is of every activity of the run, and the one with less left says the cause", () => {
  const spent = { seconds: 9000, costMicroUsd: 15_000_000 };
  const occurrences = [before(spent), occurrence()];
  const run = spending({}, { occurrences });
  expect(balancesOf(run, "0")).toEqual({
    "occurrence-time": 5400,
    "occurrence-cost": 12_500_000,
    "reserve-time": 1800,
    "reserve-cost": 5_000_000,
  });
  expect(secondsLeft(run, "0")).toBe(1800);
  expect(judge(run, { unrecordedSeconds: 1800 })).toBe("reserve-time");
});

test("a reserve of zero, and one below what was spent", () => {
  expect(judge(spending({}, reserve(0, 0)))).toBe("reserve-time");
  expect(judge(spending({}, reserve(1, 0)))).toBe("reserve-cost");
  expect(judge(spending({ costMicroUsd: 7 }, reserve(1, 5)))).toBe("reserve-cost");
});

test("both at the same place: the one of the activity", () =>
  expect(judge(spending({ seconds: 5400 }, reserve(90, 1)))).toBe("occurrence-time"));

test("the message that brings the result is not judged by its cost, and the time still is", () => {
  const run = spending({ costMicroUsd: 12_500_001 });
  expect(judge(run, { judgesCost: false })).toBeNull();
  expect(judge(run, { judgesCost: false, unrecordedSeconds: 5400 })).toBe("occurrence-time");
});

test("what no agent does only has the reserve", () => {
  const limits = { attempts: 3, minutes: null, costMicroUsd: null };
  const run = spending({}, { occurrences: [before({}), occurrence({ limits })] });
  expect(balancesOf(run, "0")).toMatchObject({
    "occurrence-time": Number.POSITIVE_INFINITY,
    "occurrence-cost": Number.POSITIVE_INFINITY,
    "reserve-time": 10_800,
  });
});

describe("a new reserve", () => {
  const at = "2026-12-30T10:05:00.000Z";
  const closed = { from: at, to: at, markedAt: at };
  test("ends the ones in a turn, and only them", () => {
    const end = { at: "2026-12-30T10:01:00.000Z", cause: "level" } as const;
    const run = spending(
      { costMicroUsd: 7 },
      {
        ...reserve(10, 7),
        invocations: [
          invocation(),
          invocation({ id: "i2", turns: [closed] }),
          invocation({ id: "i3", end }),
        ],
      },
    );
    expect(requireEndAtLimits(run, at).invocations.map((each) => each.end)).toEqual([
      { at, cause: "reserve-cost" },
      null,
      end,
    ]);
    const enough = { ...run, reserve: { ...run.reserve, costMicroUsd: 8 } };
    expect(requireEndAtLimits(enough, at)).toBe(enough);
  });
});
