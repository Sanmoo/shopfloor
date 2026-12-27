import { expect, test } from "vitest";
import { systemClock } from "../../src/clock/index.ts";

test("now is the calendar, without fractions of a millisecond", () => {
  const before = Date.now();
  const now = systemClock.now();

  expect(now.epochNanoseconds % 1_000_000n).toBe(0n);
  expect(now.epochMilliseconds).toBeGreaterThanOrEqual(before);
  expect(now.epochMilliseconds).toBeLessThanOrEqual(Date.now());
});

test("sleep waits, and elapsed measures it", async () => {
  const start = systemClock.elapsed();
  await systemClock.sleep(20);

  // A timer may fire a fraction of a millisecond early.
  expect(systemClock.elapsed() - start).toBeGreaterThanOrEqual(19);
});

test("an aborted sleep ends early, without an error", async () => {
  const controller = new AbortController();
  const start = systemClock.elapsed();
  const sleep = systemClock.sleep(60_000, controller.signal);
  controller.abort();

  await expect(sleep).resolves.toBeUndefined();
  expect(systemClock.elapsed() - start).toBeLessThan(5_000);
});
