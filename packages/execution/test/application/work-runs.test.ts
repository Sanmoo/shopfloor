import { operatingConditionStandIn } from "@factory/administration/api-test/operating-condition";
import {
  definitionContentStandIn,
  sampleDefinition,
} from "@factory/definition/api-test/definition-content";
import { describe, expect, test } from "vitest";
import { ordersOver } from "../orders.ts";
import { createWorkRuns } from "../../src/application/work-runs.ts";
import { nothing, recordsInMemory, type Kept } from "../doubles/records.ts";
import { endless, type Writes } from "../doubles/writes.ts";
import { verify } from "../domain/verify.ts";
import { requestOf } from "../request.ts";

const definition = sampleDefinition();
const request = requestOf("r1", "u1");

/** The use cases over what is kept. `during`: happens while a neighbor answers. */
function factory(
  kept: Kept,
  writes: Writes = endless(),
  during: Partial<Record<Call, Event>> = {},
) {
  const stores = recordsInMemory(kept, writes);
  const operatingCondition = operatingConditionStandIn();
  const definitionContent = definitionContentStandIn();
  definitionContent.keep(definition);
  const workRuns = createWorkRuns({
    ...stores,
    operatingCondition: {
      async check(input) {
        await during["the operating condition"]?.(kept);
        return await operatingCondition.check(input);
      },
    },
    definitionContent: {
      ...definitionContent,
      async read(input) {
        await during["the Definition"]?.(kept);
        return await definitionContent.read(input);
      },
    },
    bytesOf: (text) => text.length,
    newId: () => "s1",
    now: () => "2026-12-30T10:00:00.000Z",
    wake: () => undefined,
  });
  return {
    workRuns,
    definitionContent,
    ...ordersOver({ ...stores, operatingCondition }),
  };
}
type Call = "the operating condition" | "the Definition";
type Event = (kept: Kept) => Promise<unknown>;

describe.each([
  ["a process that can be read", false],
  ["a process that cannot be read", true],
])("the start of %s is one write", (_name, isDamaged) => {
  test.each([0, 1])("a fall after %i of them, and once more", async (last) => {
    const kept = nothing();
    const create = (writes: Writes) => {
      const created = factory(kept, writes);
      if (isDamaged) created.definitionContent.damage(definition.version);
      return created.workRuns;
    };

    const falls = { done: 0, last };
    await create(falls)
      .implement(request)
      .catch(() => undefined);
    expect(falls.done).toBe(last);
    expect(kept.runs.size).toBe(last);

    // Who asked never heard the answer, and asks again.
    const writes = endless();
    expect(await create(writes).implement(request)).toEqual({ kind: "accepted" });
    expect(writes.done).toBe(1 - last);
    expect(verify(definition.processes["standard"]!, kept.runs.get("r1")!)).toEqual([]);
  });
});

const level = { version: 1, level: "interrupted" } as const;
const reserve = { version: 2, minutes: 5, costMicroUsd: 5 };

describe.each<Call>(["the operating condition", "the Definition"])("while %s answers", (call) => {
  test.each<{ event: string; happens: Event; answer: object; after: object }>([
    {
      event: "the level is set to `ended`",
      happens: (kept) =>
        factory(kept).runControl.setLevel({ run: "r1", version: 1, level: "ended" }),
      answer: { kind: "already-ended" },
      after: [],
    },
    {
      event: "another level is set",
      happens: (kept) => factory(kept).runControl.setLevel({ run: "r1", ...level }),
      answer: { kind: "accepted" },
      after: [{ request, level }],
    },
    {
      event: "a reserve is set",
      happens: (kept) => factory(kept).runReserve.set({ run: "r1", ...reserve }),
      answer: { kind: "accepted" },
      after: [{ request, reserve }],
    },
    {
      event: "another run takes the unit",
      happens: (kept) => factory(kept).workRuns.implement(requestOf("r2", "u1")),
      answer: { kind: "unit-busy", run: "r2" },
      after: [{ request: requestOf("r2", "u1") }],
    },
    {
      event: "the same request arrives",
      happens: (kept) => factory(kept).workRuns.implement(request),
      answer: { kind: "accepted" },
      after: [{ request }],
    },
  ])("$event", async ({ happens, answer, after }) => {
    const kept = nothing();
    const { workRuns } = factory(kept, endless(), { [call]: happens });
    expect(await workRuns.implement(request)).toEqual(answer);
    expect([...kept.runs.values()]).toMatchObject(after);
  });
});
