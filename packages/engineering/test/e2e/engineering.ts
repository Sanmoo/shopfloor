import { definitionContentStandIn } from "@factory/definition/api-test/definition-content";
import { controlledClock } from "@factory/shared/controlled-clock";
import { memoryDatabase } from "@factory/shared/sqlite";
import type { TestContext } from "vitest";
import { steps } from "../../src/adapters/records.ts";
import { createEngineering, type Lifecycle, type Module } from "../../src/module.ts";

export const clock = () => controlledClock("2026-12-26T10:00:00.000Z");

/** The real module, over a database in memory. */
export async function engineeringFor(t: TestContext) {
  const memory = memoryDatabase(steps);
  /** Sees and changes the records from outside the module. */
  const database = memory.open();
  const definitionContent = definitionContentStandIn();
  const create = () =>
    createEngineering(
      {
        directory: "records/engineering",
        off: [],
        clock: clock(),
        definition: { definitionContent },
      },
      { openDatabase: () => memory.open() },
    );
  let module: Module & Lifecycle = await create();
  t.onTestFinished(() => {
    module.close();
    database.close();
    memory.discard();
  });
  return {
    database,
    definitionContent,
    module: () => module,
    /** Over the same records, as a new Controller. */
    restart: async () => {
      module.close();
      module = await create();
      return module;
    },
    /** The record of the Change of the unit is no longer what was kept. */
    damageChange: (unit: string) =>
      database.transaction((db) =>
        db.run("UPDATE changes SET document = substr(document, 2) WHERE id = ?", unit),
      ),
  };
}
