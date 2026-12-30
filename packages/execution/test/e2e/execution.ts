import { operatingConditionStandIn } from "@factory/administration/api-test/operating-condition";
import {
  definitionContentStandIn,
  sampleDefinition,
} from "@factory/definition/api-test/definition-content";
import { controlledClock } from "@factory/shared/controlled-clock";
import { memoryDatabase } from "@factory/shared/sqlite";
import { expect, type TestContext } from "vitest";
import { recordsIn, runsIn, steps } from "../../src/adapters/records.ts";
import {
  createExecution,
  type Adapters,
  type Execution,
  type Lifecycle,
} from "../../src/module.ts";
import { requestOf } from "../request.ts";

export const instant = "2026-12-30T10:00:00.000Z";

/** The real module, over a database in memory. */
export async function executionFor(t: TestContext, adapters: Partial<Adapters> = {}) {
  const memory = memoryDatabase(steps);
  const operatingCondition = operatingConditionStandIn();
  const definitionContent = definitionContentStandIn();
  const clock = controlledClock(instant);
  const create = () =>
    createExecution(
      { directory: "in-memory", clock, operatingCondition, definitionContent },
      { ...adapters, openDatabase: () => memory.open() },
    );
  let module: Execution & Lifecycle = await create();
  const database = memory.open();
  t.onTestFinished(() => {
    module.close();
    database.close();
    memory.discard();
  });
  return {
    clock,
    /** What is recorded, without the module. */
    database,
    records: recordsIn(database),
    runs: runsIn(database, clock),
    definitionContent,
    module: () => module,
    stop: async () => void (operatingCondition.isStopping = true),
    /** Over the same records, as a new Controller. */
    restart: async () => {
      module.close();
      operatingCondition.isStopping = false;
      module = await create();
      await module.recover();
      return module;
    },
  };
}

/** `r1` and `r2`, the runs of the cases, already started. */
export async function startedExecutionFor(t: TestContext) {
  const execution = await executionFor(t);
  execution.definitionContent.keep(sampleDefinition());
  const { workRuns } = execution.module();
  for (const [run, unit] of [
    ["r1", "u1"],
    ["r2", "u2"],
  ] as const)
    expect(await workRuns.implement(requestOf(run, unit))).toEqual({ kind: "accepted" });
  return execution;
}
