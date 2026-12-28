import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { controlledClock } from "@factory/shared/controlled-clock";
import { createLog } from "@factory/shared/log";
import { memoryDatabase } from "@factory/shared/sqlite";
import type { TestContext } from "vitest";
import { configurationValidationStandIn } from "../../api-test/configuration-validation.ts";
import { installationChangesStandIn } from "../../api-test/installation-changes.ts";
import { recordsClosureStandIn } from "../../api-test/records-closure.ts";
import { safeStopStandIn } from "../../api-test/safe-stop.ts";
import { steps } from "../../src/adapters/records.ts";
import type { Window } from "../../src/api/provider-usage.ts";
import {
  createAdministration,
  openInstallation,
  type Administration,
  type Deps,
  type Lifecycle,
} from "../../src/module.ts";
import { temporaryFolder } from "./folder.ts";

/** The real module, over a temporary root, with its `state.json`, and a database in memory. */
export async function administrationFor(t: TestContext) {
  const root = await temporaryFolder(t);
  const file = join(root, "config.yaml");
  const records = join(root, "records");
  const clock = controlledClock("2026-12-24T10:00:00.000Z");
  const installation = openInstallation({ root, release: "0.1.0", clock });
  await mkdir(records);
  await installation.writeState(records);
  const memory = memoryDatabase(steps);
  const validators = {
    definition: configurationValidationStandIn(),
    resources: configurationValidationStandIn(),
  };
  const changes = {
    execution: installationChangesStandIn(),
    resources: installationChangesStandIn(),
  };
  const stops = { execution: safeStopStandIn(), resources: safeStopStandIn() };
  const closures = { execution: recordsClosureStandIn(), resources: recordsClosureStandIn() };
  /** What the assembly hands over of the providers. */
  const provider: { usage: ReturnType<Deps["usage"]>; windows: readonly Window[] } = {
    usage: { modules: [], credentials: [], windows: [] },
    windows: [],
  };
  /** The lines of the log. */
  const logged: string[] = [];
  /** When the module called `exit`. */
  const exits: [result: string, at: string][] = [];
  const create = (mode: "controller" | "cli") =>
    createAdministration(
      {
        directory: join(records, "administration"),
        root,
        release: "0.1.0",
        stateFile: join(records, "state.json"),
        credentials: join(root, "credentials"),
        mode,
        clock,
        log: createLog(
          "administration",
          clock,
          () => {},
          (line) => logged.push(line),
        ),
        configurationValidation: validators,
        installationChanges: changes,
        safeStop: stops,
        recordsClosure: closures,
        usage: () => provider.usage,
        readWindows: async () => provider.windows,
        exit: (result) => exits.push([result, String(clock.now())]),
      },
      { openDatabase: () => memory.open() },
    );
  let module: Administration & Lifecycle = await create("controller");
  t.onTestFinished(async () => {
    await module.stop();
    module.close();
    memory.discard();
  });

  return {
    root,
    file,
    clock,
    installation,
    memory,
    validators,
    changes,
    stops,
    closures,
    provider,
    logged,
    exits,
    create,
    module: () => module,
    /** Over the same records. Only a Controller recovers. */
    restart: async (mode: "controller" | "cli" = "controller") => {
      await module.stop();
      module.close();
      module = await create(mode);
      if (mode === "controller") await module.recover();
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
