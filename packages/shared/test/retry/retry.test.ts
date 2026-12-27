import { expect, test } from "vitest";
import { delay, effectCheck, internalFailure, observation, urgent } from "../../src/retry/index.ts";

test.each([
  ["effectCheck", effectCheck, [10, 20, 30, 240, 300, 1800, 1800]],
  ["observation", observation, [60, 120, 240, 480, 900, 900, 900]],
  ["internalFailure", internalFailure, [1, 10, 60, 300, 900, 900, 900]],
  ["urgent", urgent, [1, 10, 60, 60, 60, 60, 60]],
])("%s waits its steps, and then its interval", (_name, series, seconds) => {
  expect(seconds.map((_, done) => delay(series, done))).toEqual(seconds);
});

test("effectCheck ends at the 30th step, 12 h 40 min later", () => {
  const steps = Array.from({ length: 30 }, (_, done) => delay(effectCheck, done) ?? Number.NaN);

  expect(steps.reduce((sum, seconds) => sum + seconds)).toBe((12 * 60 + 40) * 60);
  expect(delay(effectCheck, 30)).toBeNull();
});
