import { operatingConditionStandIn } from "@factory/administration/api-test/operating-condition";
import { memoryDatabase } from "@factory/shared/sqlite";
import type { TestContext } from "vitest";
import { recordsIn, steps } from "../../src/adapters/records.ts";
import { createExecution, type Execution, type Lifecycle } from "../../src/module.ts";

/** The real module, over a database in memory. */
export async function executionFor(t: TestContext) {
  const memory = memoryDatabase(steps);
  const operatingCondition = operatingConditionStandIn();
  const create = () =>
    createExecution(
      { directory: "in-memory", operatingCondition },
      { openDatabase: () => memory.open() },
    );
  let module: Execution & Lifecycle = await create();
  const database = memory.open();
  t.onTestFinished(() => {
    module.close();
    database.close();
    memory.discard();
  });
  return {
    /** What is recorded, without the module. */
    database,
    records: recordsIn(database),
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
