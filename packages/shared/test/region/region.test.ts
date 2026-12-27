import { expect, test } from "vitest";
import { controlledClock } from "../../src/controlled-clock/index.ts";
import { createRegion } from "../../src/region/index.ts";

test("one at a time, in the order of arrival, also after one that throws", async () => {
  const clock = controlledClock("2026-12-24T10:00:00Z");
  const region = createRegion(1);
  const steps: string[] = [];
  const work = (name: string, ms: number) => async () => {
    steps.push(`${name} enters`);
    await clock.sleep(ms);
    steps.push(`${name} leaves`);
    if (name === "a") throw new Error("broken");
    return name;
  };
  const all = Promise.allSettled([
    region(work("a", 30)),
    region(work("b", 20)),
    region(work("c", 10)),
  ]);
  await clock.advance(60);

  expect(await all).toEqual([
    { status: "rejected", reason: new Error("broken") },
    { status: "fulfilled", value: "b" },
    { status: "fulfilled", value: "c" },
  ]);
  expect(steps).toEqual(["a enters", "a leaves", "b enters", "b leaves", "c enters", "c leaves"]);
});

test("from inside a region, only one of a greater position is entered", async () => {
  const first = createRegion(1);
  const second = createRegion(2);
  const work = async () => "done";

  expect(await first(() => second(work))).toBe("done");
  await expect(second(() => first(work))).rejects.toThrow("region 1 entered from inside region 2");
  await expect(first(() => first(work))).rejects.toThrow("region 1 entered from inside region 1");
  // The refusals held nobody.
  expect(await first(() => second(work))).toBe("done");
});
