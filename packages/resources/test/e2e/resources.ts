import type { Log } from "@factory/shared/log";
import { memoryDatabase } from "@factory/shared/sqlite";
import type { TestContext } from "vitest";
import { steps } from "../../src/adapters/records.ts";
import { createResources, type Lifecycle, type ResourcesModule } from "../../src/module.ts";
import { neighborsOf } from "../neighbors.ts";

/** The real module, over a database in memory. */
export function resourcesFor(t: TestContext) {
  const memory = memoryDatabase(steps);
  const neighbors = neighborsOf();
  const logged: Parameters<Log>[0][] = [];
  let module: (ResourcesModule & Lifecycle) | undefined;
  t.onTestFinished(() => {
    module?.close();
    memory.discard();
  });
  return {
    neighbors,
    logged,
    /** Again over the same records, as a new Controller. */
    open: async () => {
      module?.close();
      module = await createResources(
        { directory: "/nowhere", log: (entry) => void logged.push(entry), ...neighbors },
        { openDatabase: () => memory.open() },
      );
      return module;
    },
  };
}
