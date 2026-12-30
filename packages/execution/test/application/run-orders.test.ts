import { operatingConditionStandIn } from "@factory/administration/api-test/operating-condition";
import { describe, expect, test } from "vitest";
import { createRunOrders } from "../../src/application/run-orders.ts";
import { recordsInMemory, type Kept } from "../doubles/records.ts";
import { endless } from "../doubles/writes.ts";

const run = "r1";
const operatingCondition = operatingConditionStandIn();
const nothing = (): Kept => ({ levels: new Map(), reserves: new Map(), units: new Map() });

type Orders = ReturnType<typeof createRunOrders>;

const interrupted = { version: 1, level: "interrupted" } as const;
const reserve = { version: 2, minutes: 60, costMicroUsd: 5_000_000 };
const endedAt = "2026-12-24T10:00:00.000Z";

describe.each<{
  name: string;
  act: (orders: Orders) => Promise<unknown>;
  after: Partial<Kept>;
  /** To the same request once more: nothing was recorded, and it was. */
  again: readonly [string, string];
}>([
  {
    name: "the level",
    act: ({ runControl }) => runControl.setLevel({ run, ...interrupted }),
    after: { levels: new Map([[run, interrupted]]) },
    again: ["set", "not-newer"],
  },
  {
    name: "the reserve",
    act: ({ runReserve }) => runReserve.set({ run, ...reserve }),
    after: { reserves: new Map([[run, reserve]]) },
    again: ["set", "not-newer"],
  },
  {
    name: "the end of the unit",
    act: ({ runUnits }) => runUnits.end({ unit: "u1", endedAt }),
    after: { units: new Map([["u1", endedAt]]) },
    again: ["recorded", "recorded"],
  },
])("$name is one write", ({ act, after, again }) => {
  test.each([0, 1])("a fall after %i of them, and once more", async (last) => {
    const kept = nothing();
    const create = (writes: { done: number; last: number }) =>
      createRunOrders({ records: recordsInMemory(kept, writes), operatingCondition });

    const falls = { done: 0, last };
    await act(create(falls)).catch(() => undefined);
    expect(falls.done).toBe(last);
    expect(kept).toEqual(last === 0 ? nothing() : { ...nothing(), ...after });

    // Who asked never heard the answer, and asks again.
    expect(await act(create(endless()))).toEqual({ kind: again[last] });
    expect(kept).toEqual({ ...nothing(), ...after });
  });
});

test("a stricter level is recorded even if nobody can answer for the Installation", async () => {
  const { runControl } = createRunOrders({
    records: recordsInMemory(nothing(), endless()),
    operatingCondition: { check: () => Promise.reject(new Error("no records")) },
  });
  await expect(runControl.setLevel({ run, version: 1, level: "free" })).rejects.toThrow("records");
  expect(await runControl.setLevel({ run, version: 1, level: "ended" })).toEqual({ kind: "set" });
});
