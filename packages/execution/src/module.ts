import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { CandidateValidation } from "@factory/definition/api/candidate-validation";
import type { DefinitionContent } from "@factory/definition/api/definition-content";
import { textOf, type Clock } from "@factory/shared/clock";
import {
  createDatabase,
  databaseVersion,
  migrateDatabase,
  openDatabase,
  type Database,
  type Step,
} from "@factory/shared/sqlite";
import { hasClaudeCode } from "./adapters/agent-process/bridge.ts";
import { checkIsolation } from "./adapters/agent-process/machine-checks.ts";
import { release } from "./adapters/agent-process/space.ts";
import { modelCatalog } from "./adapters/pi/catalog.ts";
import { recordsIn, runsIn, steps } from "./adapters/records.ts";
import type { RunControl } from "./api/run-control.ts";
import type { RunReserve } from "./api/run-reserve.ts";
import type { RunUnits } from "./api/run-units.ts";
import type { WorkRuns } from "./api/work-runs.ts";
import type { ModelCatalog } from "./application/agent-port.ts";
import { createCandidateValidation } from "./application/candidate-validation.ts";
import { createRunOrders } from "./application/run-orders.ts";
import { createWorkRuns } from "./application/work-runs.ts";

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
  clock: Clock;
  operatingCondition: OperatingCondition;
  definitionContent: DefinitionContent;
};

export type Adapters = {
  readonly openDatabase: (path: string, steps: readonly Step[]) => Database;
  readonly catalog: ModelCatalog;
  readonly hasClaudeCode: () => boolean;
};

export type Execution = {
  workRuns: WorkRuns;
  runControl: RunControl;
  runReserve: RunReserve;
  runUnits: RunUnits;
  candidateValidation: CandidateValidation;
};

export async function createExecution(
  { directory, clock, operatingCondition, definitionContent }: Deps,
  {
    openDatabase: open = openDatabase,
    catalog = modelCatalog,
    hasClaudeCode: isInstalled = hasClaudeCode,
  }: Partial<Adapters> = {},
): Promise<Execution & Lifecycle> {
  const database = open(databaseIn(directory), steps);
  const runs = runsIn(database, clock);
  const records = recordsIn(database);
  return {
    ...createRunOrders({ runs, records, operatingCondition }),
    workRuns: createWorkRuns({
      runs,
      records,
      operatingCondition,
      definitionContent,
      bytesOf: (text) => Buffer.byteLength(text),
      newId: () => randomUUID(),
      now: () => textOf(clock.now()),
    }),
    candidateValidation: createCandidateValidation({
      definitionContent,
      catalog,
      hasClaudeCode: isInstalled,
      release,
    }),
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
