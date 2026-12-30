import { textOf } from "@factory/shared/clock";
import { expect, test } from "vitest";
import { afterLook, beginLooks, isLookDue } from "../../src/domain/looks.ts";

const since = "2026-12-28T22:00:00.000Z";
const day = (time: string) => `2026-12-28T${time}.000Z`;

test("the looks after the first: 10 s, 30 s, 1, 5 and 10 min, and then every 30 min, without an end", () => {
  let looks = beginLooks(since);
  const instants: string[] = [];
  for (let done = 0; done < 32; done += 1) {
    expect(isLookDue(looks, looks.nextAt)).toBe(true);
    looks = afterLook(looks, looks.nextAt);
    instants.push(looks.nextAt.slice(11, 19));
  }
  expect(instants.slice(0, 6)).toEqual([
    "22:00:10",
    "22:00:30",
    "22:01:00",
    "22:05:00",
    "22:10:00",
    "22:40:00",
  ]);
  expect(instants.slice(29)).toEqual(["10:40:00", "11:10:00", "11:40:00"]);
  expect(looks.since).toBe(since);
});

test("a look that is late does not move the next one, and the ones that passed are not made", () => {
  const fourth = { since, done: 4, nextAt: day("22:05:00") };
  expect(isLookDue(fourth, day("22:04:59"))).toBe(false);
  expect(afterLook(fourth, day("22:05:40"))).toEqual({ since, done: 5, nextAt: day("22:10:00") });
  expect(afterLook(fourth, day("22:10:00"))).toEqual({ since, done: 6, nextAt: day("22:40:00") });
  expect(afterLook(fourth, "2026-12-29T03:08:00.000Z")).toMatchObject({
    nextAt: "2026-12-29T03:10:00.000Z",
  });
});

test("with a clock that went back, it looks now, and goes on from now", () => {
  const sixth = { since, done: 6, nextAt: day("22:40:00") };
  expect(isLookDue(sixth, day("22:10:00"))).toBe(false);
  expect(isLookDue(sixth, day("22:09:59"))).toBe(true);
  const next = afterLook(sixth, day("20:00:00"));
  expect(next).toEqual({ since, done: 7, nextAt: day("20:30:00") });
  expect(isLookDue(next, day("20:00:00"))).toBe(false);
  expect(
    isLookDue(beginLooks(since), textOf(Temporal.Instant.from(since).subtract({ minutes: 5 }))),
  ).toBe(true);
});
