import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { InstallationChanges } from "@factory/administration/api/installation-changes";
import type { DefinitionContent } from "@factory/definition/api/definition-content";
import type { Clock } from "@factory/shared/clock";
import {
  createDatabase,
  databaseVersion,
  migrateDatabase,
  openDatabase,
  type Database,
  type Step,
} from "@factory/shared/sqlite";
import { failures } from "@factory/shared/work-loop";
import { changesIn, steps } from "./adapters/records.ts";
import type { EngineeringFailures } from "./api/engineering-failures.ts";
import type { WorkUnits } from "./api/work-units.ts";
import { createWorkUnits } from "./application/work-units.ts";

const databaseIn = (directory: string) => join(directory, "records.db");

export function createRecords(directory: string): void {
  mkdirSync(directory, { mode: 0o700 });
  createDatabase(databaseIn(directory), steps);
}

export function migrateRecords(directory: string): void {
  migrateDatabase(databaseIn(directory), steps);
}

export function recordsVersion(directory: string): { found: number; expected: number } {
  return { found: databaseVersion(databaseIn(directory)), expected: steps.length };
}

export type Lifecycle = {
  recover(): Promise<void>;
  start(): void;
  stop(): Promise<void>;
  close(): void;
};

/** What is built and still off. */
export type Off = never;

export type Deps = {
  /** `records/engineering`. */
  directory: string;
  off: readonly Off[];
  clock: Clock;
  definition: { definitionContent: DefinitionContent };
};

export type Adapters = {
  readonly openDatabase: (path: string, steps: readonly Step[]) => Database;
};

export type Module = {
  workUnits: WorkUnits;
  engineeringFailures: EngineeringFailures;
  installationChanges: InstallationChanges;
};

export async function createEngineering(
  deps: Deps,
  adapters: Partial<Adapters> = {},
): Promise<Module & Lifecycle> {
  const { directory, clock, definition } = deps;
  const { openDatabase: open = openDatabase } = adapters;
  const database = open(databaseIn(directory), steps);
  const changes = changesIn(database, clock);
  return {
    workUnits: createWorkUnits({ ...definition, changes }),
    engineeringFailures: {
      list: async () => ({
        kind: "read",
        failures: failures(database),
        unreadable: changes.damaged().map((id) => ({ what: "a Mudança", id })),
      }),
    },
    installationChanges: {
      // Every act reads what it needs when it runs.
      changed: async () => ({ kind: "noted" }),
    },
    async recover() {
      // A fall leaves nothing outside the database.
    },
    start() {
      // Every act ends in its own call: nothing stays pending for a loop.
    },
    async stop() {
      // The same.
    },
    close: () => database.close(),
  };
}
