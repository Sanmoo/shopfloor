import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { InstallationChanges } from "@factory/administration/api/installation-changes";
import {
  createDatabase,
  databaseVersion,
  migrateDatabase,
  openDatabase,
  type Database,
  type Step,
} from "@factory/shared/sqlite";
import { steps } from "./adapters/records.ts";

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
  /** `records/steering`. */
  directory: string;
  off: readonly Off[];
};

export type Adapters = {
  readonly openDatabase: (path: string, steps: readonly Step[]) => Database;
};

export type Module = {
  installationChanges: InstallationChanges;
};

export async function createSteering(
  { directory }: Deps,
  { openDatabase: open = openDatabase }: Partial<Adapters> = {},
): Promise<Module & Lifecycle> {
  const database = open(databaseIn(directory), steps);
  return {
    installationChanges: {
      // Nothing here depends on the Installation yet.
      changed: async () => ({ kind: "noted" }),
    },
    async recover() {
      // A fall leaves nothing outside the database.
    },
    start() {
      // Nothing stays pending for a loop yet.
    },
    async stop() {
      // The same.
    },
    close: () => database.close(),
  };
}
