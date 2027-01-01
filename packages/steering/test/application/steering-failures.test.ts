import { expect, test } from "vitest";
import { linked } from "./linked.ts";

test("a damaged record in another module is there after four minutes, until somebody recovers it: nobody counts how many times it was asked for", async () => {
  const { label, go, works, process, engineering } = await linked();
  label();
  await go(2);
  const { kept } = engineering.changeSituation;
  const { unit } = works()[0]!;
  const before = kept.get(unit)!;
  const steps = async () => (await process().steeringFailures.list()).steps;
  kept.set(unit, "unreadable");
  await go(4);
  expect(await steps()).toEqual([]);
  await go(1);
  expect(await steps()).toMatchObject([{ unit, step: "read-change" }]);
  kept.set(unit, before);
  await go(1);
  expect(await steps()).toEqual([]);
});
