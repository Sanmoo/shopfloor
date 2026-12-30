import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import {
  createDatabase,
  databaseVersion,
  migrateDatabase,
  openDatabase,
  type Database,
  type Step,
} from "@factory/shared/sqlite";
import { checkIsolation } from "./adapters/agent-process/machine-checks.ts";
import { recordsIn, steps } from "./adapters/records.ts";
import type { RunControl } from "./api/run-control.ts";
import type { RunReserve } from "./api/run-reserve.ts";
import type { RunUnits } from "./api/run-units.ts";
import { createRunOrders } from "./application/run-orders.ts";

/** Whether this machine can isolate an agent: one text for each refusal. None: it can. */
export const machineChecks = (): Promise<readonly string[]> => checkIsolation();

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

export type Deps = {
  /** `records/execution`. */
  directory: string;
  operatingCondition: OperatingCondition;
};

export type Adapters = {
  readonly openDatabase: (path: string, steps: readonly Step[]) => Database;
};

export type Execution = {
  runControl: RunControl;
  runReserve: RunReserve;
  runUnits: RunUnits;
};

export async function createExecution(
  { directory, operatingCondition }: Deps,
  { openDatabase: open = openDatabase }: Partial<Adapters> = {},
): Promise<Execution & Lifecycle> {
  const database = open(databaseIn(directory), steps);
  return {
    ...createRunOrders({ records: recordsIn(database), operatingCondition }),
    async recover() {
      // Every act is one transaction: a fall leaves nothing behind.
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
