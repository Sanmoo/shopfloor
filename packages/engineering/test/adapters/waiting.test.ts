import type { Clock } from "@factory/shared/clock";
import { controlledClock } from "@factory/shared/controlled-clock";
import { expect, test, vi } from "vitest";
import { createWaiting } from "../../src/adapters/waiting.ts";

test("what ends in time leaves no timer behind", async () => {
  const clock = controlledClock("2026-12-26T10:00:00.000Z");
  const sleep = vi.fn<Clock["sleep"]>((ms, signal) => clock.sleep(ms, signal));
  const endsWithin = createWaiting({ ...clock, sleep }, new AbortController().signal);

  expect(await endsWithin(60_000, Promise.resolve())).toBe(true);

  expect(sleep.mock.calls.map(([ms, signal]) => [ms, signal!.aborted])).toEqual([[60_000, true]]);
});
