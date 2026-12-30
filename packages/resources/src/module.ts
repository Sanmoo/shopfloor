import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { ConfigurationHold } from "@factory/administration/api/configuration-hold";
import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { SandboxProviders } from "@factory/administration/api/sandbox-providers";
import type { Log } from "@factory/shared/log";
import {
  createDatabase,
  databaseVersion,
  migrateDatabase,
  openDatabase,
  type Database,
} from "@factory/shared/sqlite";
import { executionCapacityIn, steps } from "./adapters/records.ts";
import type { DeclarationCheck } from "./api/declaration-check.ts";
import type { SlotChanges } from "./api/slot-changes.ts";
import type { Slots } from "./api/slots.ts";
import { declarationCheck } from "./application/declaration-check.ts";
import { createSlots } from "./application/slots.ts";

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
  /** `records/resources`. */
  directory: string;
  log: Log;
  operatingCondition: OperatingCondition;
  configurationHold: ConfigurationHold;
  sandboxProviders: SandboxProviders;
  /** Of Steering. */
  slotChanges: SlotChanges;
};

export type Adapters = { openDatabase(): Database };

export type ResourcesModule = { declarationCheck: DeclarationCheck; slots: Slots };

export async function createResources(
  deps: Deps,
  adapters: Partial<Adapters> = {},
): Promise<ResourcesModule & Lifecycle> {
  const { directory, log } = deps;
  const open = adapters.openDatabase ?? (() => openDatabase(databaseIn(directory), steps));
  const database = open();
  return {
    declarationCheck,
    slots: createSlots({
      ...deps,
      capacity: executionCapacityIn(database),
      reportLostHint: (error) => log({ code: "slot-changes-failed", error }),
    }),
    async recover() {
      // Every act ends in its own call: a fall leaves nothing by halves.
    },
    start() {
      // The same: nothing stays pending for a loop.
    },
    async stop() {
      // The same.
    },
    close: () => database.close(),
  };
}
