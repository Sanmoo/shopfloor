import { expect, test } from "vitest";
import { ceilingOf } from "../../src/domain/cycle.ts";

test.for<[works: number, tickets: number, sources: number, ceiling: number | null]>([
  [0, 0, 1, 60],
  [0, 1, 1, 120],
  [3, 20, 1, 120],
  [0, 0, 2, 120],
  [4, 20, 1, 120],
  [34, 44, 11, 120],
  [34, 45, 11, 360],
  [35, 44, 11, 360],
  [34, 44, 12, 360],
  [100, 110, 25, 360],
  [101, 110, 25, null],
  [100, 111, 25, null],
  [100, 110, 26, null],
])("%i Works, %i tickets and %i sources: %s points in an hour", (scenario) => {
  const [works, tickets, sources, ceiling] = scenario;
  expect(ceilingOf({ works, tickets, sources })).toBe(ceiling);
});
