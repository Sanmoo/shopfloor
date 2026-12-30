import { controlledClock } from "@factory/shared/controlled-clock";
import { expect, test, vi } from "vitest";
import { createWithin } from "../../src/adapters/within.ts";

test("work that ends in time, or breaks, leaves nobody waiting for its deadline", async () => {
  const clock = controlledClock("2026-12-28T10:00:00.000Z");
  const sleep = vi.spyOn(clock, "sleep");
  const within = createWithin(clock);
  expect(await within(60, async () => "done")).toBe("done");
  const defect = async () => {
    throw new Error("a defect");
  };
  await expect(within(60, defect)).rejects.toThrow("a defect");
  expect(sleep.mock.calls.map(([, signal]) => signal!.aborted)).toEqual([true, true]);
});
