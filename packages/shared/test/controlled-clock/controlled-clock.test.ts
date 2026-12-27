import { expect, test } from "vitest";
import { controlledClock } from "../../src/controlled-clock/index.ts";

const start = "2026-12-24T10:00:00.000Z";

test("advance wakes the sleepers in order, each at its own instant", async () => {
  const clock = controlledClock(start);
  const woken: string[] = [];
  const sleeper = async (name: string, ms: number) => {
    await clock.sleep(ms);
    woken.push(`${name} ${clock.now().toString()} ${clock.elapsed()}`);
  };
  const late = sleeper("late", 3_000);
  // It sleeps again while the clock advances.
  const twice = sleeper("first", 1_000).then(() => sleeper("second", 1_000));
  const beyond = sleeper("beyond", 5_001);
  await clock.advance(5_000);

  expect(woken).toEqual([
    "first 2026-12-24T10:00:01Z 1000",
    "second 2026-12-24T10:00:02Z 2000",
    "late 2026-12-24T10:00:03Z 3000",
  ]);
  expect(clock.now().toString()).toBe("2026-12-24T10:00:05Z");
  expect(clock.elapsed()).toBe(5_000);

  await clock.advance(1);
  await Promise.all([late, twice, beyond]);
});

test("set moves now, and neither elapsed nor the sleepers", async () => {
  const clock = controlledClock(start);
  let isAwake = false;
  const sleep = clock.sleep(1_000).then(() => (isAwake = true));
  clock.set("2026-12-25T10:00:00.000Z");
  await clock.advance(999);

  expect(clock.now().toString()).toBe("2026-12-25T10:00:00.999Z");
  expect(clock.elapsed()).toBe(999);
  expect(isAwake).toBe(false);

  await clock.advance(1);
  await sleep;
});

test("an aborted sleep ends without an error, before or while it waits", async () => {
  const clock = controlledClock(start);
  const controller = new AbortController();
  const sleep = clock.sleep(1_000, controller.signal);
  controller.abort();

  await expect(sleep).resolves.toBeUndefined();
  await expect(clock.sleep(1_000, controller.signal)).resolves.toBeUndefined();
  expect(clock.elapsed()).toBe(0);
});
