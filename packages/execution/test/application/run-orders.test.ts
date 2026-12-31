import { operatingConditionStandIn } from "@factory/administration/api-test/operating-condition";
import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { describe, expect, test, vi } from "vitest";
import { createRunOrders } from "../../src/application/run-orders.ts";
import { firstProgress, newRun, type Run, unreadableProcess } from "../../src/domain/run.ts";
import { firstLevel } from "../../src/domain/orders.ts";
import { nothing, recordsInMemory, type Kept } from "../doubles/records.ts";
import { endless } from "../doubles/writes.ts";
import { working } from "../invocation.ts";
import { ordersOver, orderedAt } from "../orders.ts";
import { requestOf } from "../request.ts";

const run = "r1";
const operatingCondition = operatingConditionStandIn();
const { processes } = sampleDefinition();
const started: Run = newRun(
  requestOf(run, "u1"),
  { level: firstLevel, reserve: undefined },
  firstProgress(processes["standard"]!),
);
const runs = (change: Partial<Run> = {}) => new Map([[run, { ...started, ...change }]]);

type Orders = ReturnType<typeof ordersOver>;

const interrupted = { version: 1, level: "interrupted" } as const;
const reserve = { version: 2, minutes: 60, costMicroUsd: 5_000_000 };
const endedAt = "2026-12-24T10:00:00.000Z";

describe.each<{
  name: string;
  before?: () => Partial<Kept>;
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
    name: "the level of a run that started",
    before: () => ({ runs: runs() }),
    act: ({ runControl }) => runControl.setLevel({ run, ...interrupted }),
    after: { runs: runs({ level: interrupted }) },
    again: ["set", "not-newer"],
  },
  {
    name: "the level of a run with an agent, and the end of the agent,",
    before: () => ({ runs: new Map([[run, working(started)]]) }),
    act: ({ runControl }) => runControl.setLevel({ run, ...interrupted }),
    after: {
      runs: new Map([
        [
          run,
          {
            ...working(started, { end: { at: orderedAt, cause: "level" } }),
            level: interrupted,
          },
        ],
      ]),
    },
    again: ["set", "not-newer"],
  },
  {
    name: "the reserve of a run that started",
    before: () => ({ runs: runs() }),
    act: ({ runReserve }) => runReserve.set({ run, ...reserve }),
    after: { runs: runs({ reserve }) },
    again: ["set", "not-newer"],
  },
  {
    name: "the end of the unit",
    act: ({ runUnits }) => runUnits.end({ unit: "u1", endedAt }),
    after: { units: new Map([["u1", endedAt]]) },
    again: ["recorded", "recorded"],
  },
])("$name is one write", ({ before, act, after, again }) => {
  test.each([0, 1])("a fall after %i of them, and once more", async (last) => {
    const first = () => ({ ...nothing(), ...before?.() });
    const kept = first();
    const create = (writes: { done: number; last: number }) =>
      ordersOver({ ...recordsInMemory(kept, writes), operatingCondition });

    const falls = { done: 0, last };
    await act(create(falls)).catch(() => undefined);
    expect(falls.done).toBe(last);
    expect(kept).toEqual(last === 0 ? first() : { ...nothing(), ...after });

    // Who asked never heard the answer, and asks again.
    expect(await act(create(endless()))).toEqual({ kind: again[last] });
    expect(kept).toEqual({ ...nothing(), ...after });
  });
});

test("a stricter level is recorded even if nobody can answer for the Installation", async () => {
  const { runControl } = ordersOver({
    ...recordsInMemory(nothing(), endless()),
    operatingCondition: { check: () => Promise.reject(new Error("no records")) },
  });
  await expect(runControl.setLevel({ run, version: 1, level: "free" })).rejects.toThrow("records");
  expect(await runControl.setLevel({ run, version: 1, level: "ended" })).toEqual({ kind: "set" });
});

test.each<{
  what: string;
  act: (orders: Orders) => Promise<unknown>;
  after: Partial<Run>;
}>([
  {
    what: "a level",
    act: ({ runControl }) => runControl.setLevel({ run, version: 1, level: "free" }),
    after: { level: { version: 1, level: "free" } },
  },
  {
    what: "a reserve",
    act: ({ runReserve }) => runReserve.set({ run, ...reserve }),
    after: { reserve },
  },
])("$what reaches the run that started while the Installation answered", async ({ act, after }) => {
  const kept = nothing();
  const orders = ordersOver({
    ...recordsInMemory(kept, endless()),
    operatingCondition: {
      async check() {
        kept.runs.set(run, started);
        return { kind: "allowed" };
      },
    },
  });
  expect(await act(orders)).toEqual({ kind: "set" });
  expect(kept).toEqual({ ...nothing(), runs: runs(after) });
});

test("a reserve below what was spent asks an agent at work to end, and nobody attends it any more", async () => {
  const supervisor = {
    halt: vi.fn<() => void>(),
    isHalted: () => false,
    recheck: vi.fn<() => void>(),
    isAwaitingTool: () => false,
    unrecordedMs: () => 0,
    turn: async () => undefined,
  };
  const wake = vi.fn<() => void>();
  const kept = { ...nothing(), runs: new Map([[run, working(started)]]) };
  const { runReserve } = createRunOrders({
    ...recordsInMemory(kept, endless()),
    supervisors: new Map([["i1", supervisor]]),
    operatingCondition,
    now: () => orderedAt,
    wake,
  });
  expect(await runReserve.set({ run, ...reserve, minutes: 0 })).toEqual({ kind: "set" });
  const [ended] = kept.runs.get(run)!.invocations;
  expect(ended!.end).toEqual({ at: orderedAt, cause: "reserve-time" });
  for (const told of [supervisor.halt, supervisor.recheck, wake])
    expect(told).toHaveBeenCalledOnce();
});

test.each(["free", "suspended", "interrupted", "ended"] as const)(
  "`%s` leaves what is stopped as it was",
  async (level) => {
    const stops = [unreadableProcess("s1", endedAt)];
    const kept = { ...nothing(), runs: runs({ stops }) };
    const { runControl } = ordersOver({
      ...recordsInMemory(kept, endless()),
      operatingCondition,
    });
    await runControl.setLevel({ run, version: 1, level });
    expect(kept.runs).toEqual(runs({ stops, level: { version: 1, level } }));
  },
);
