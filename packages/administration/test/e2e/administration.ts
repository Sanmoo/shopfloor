import { randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { controlledClock } from "@factory/shared/controlled-clock";
import { memoryDatabase } from "@factory/shared/sqlite";
import type { TestContext } from "vitest";
import { configurationValidationStandIn } from "../../api-test/configuration-validation.ts";
import { steps } from "../../src/adapters/records.ts";
import { createAdministration, type Administration, type Lifecycle } from "../../src/module.ts";
import { temporaryFolder } from "./folder.ts";

/** The real module, over a temporary root and a database in memory. */
export async function administrationFor(t: TestContext) {
  const root = await temporaryFolder(t);
  const file = join(root, "config.yaml");
  const clock = controlledClock("2026-12-24T10:00:00.000Z");
  const memory = memoryDatabase(steps);
  const validators = {
    definition: configurationValidationStandIn(),
    resources: configurationValidationStandIn(),
  };
  const create = () =>
    createAdministration(
      { directory: join(root, "records"), root, clock, configurationValidation: validators },
      { openDatabase: () => memory.open() },
    );
  let module: Administration & Lifecycle = await create();
  t.onTestFinished(() => {
    module.close();
    memory.discard();
  });

  return {
    root,
    file,
    clock,
    memory,
    validators,
    module: () => module,
    /** Over the same records. */
    restart: async () => {
      module.close();
      module = await create();
      return module;
    },
    write: async (text: string) => {
      await rm(file, { force: true });
      await writeFile(file, text);
    },
    apply: (author: string) =>
      module.configurationApplication.apply({ command: { id: `1-${randomUUID()}`, author } }),
  };
}
