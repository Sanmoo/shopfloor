import type { Database, Step } from "@factory/shared/sqlite";
import type { TechnicalRecords } from "../application/ports.ts";
import { firstLevel, type LevelOrder, type ReserveOrder } from "../domain/orders.ts";

/** `early_…`: what was set for a run that did not start yet. `units`: only the ones that ended. */
export const steps: readonly Step[] = [
  `CREATE TABLE early_levels (
     run TEXT PRIMARY KEY,
     version INTEGER NOT NULL,
     level TEXT NOT NULL CHECK (level IN ('free', 'suspended', 'interrupted', 'ended'))
   ) STRICT;
   CREATE TABLE early_reserves (
     run TEXT PRIMARY KEY,
     version INTEGER NOT NULL,
     minutes INTEGER NOT NULL,
     cost_micro_usd INTEGER NOT NULL
   ) STRICT;
   CREATE TABLE units (
     unit TEXT PRIMARY KEY,
     ended_at TEXT NOT NULL
   ) STRICT;`,
];

export function recordsIn(database: Database): TechnicalRecords {
  const { read } = database;
  return {
    earlyLevel(run) {
      const sql = "SELECT version, level FROM early_levels WHERE run = ?";
      return (read.one(sql, run) as LevelOrder | undefined) ?? firstLevel;
    },
    keepEarlyLevel: (run, { version, level }) =>
      database.transaction((db) => {
        db.run("INSERT OR REPLACE INTO early_levels VALUES (?, ?, ?)", run, version, level);
      }),
    earlyReserve(run) {
      const sql = `SELECT version, minutes, cost_micro_usd AS costMicroUsd
                     FROM early_reserves WHERE run = ?`;
      return read.one(sql, run) as ReserveOrder | undefined;
    },
    keepEarlyReserve: (run, { version, minutes, costMicroUsd }) =>
      database.transaction((db) => {
        const row = [run, version, minutes, costMicroUsd];
        db.run("INSERT OR REPLACE INTO early_reserves VALUES (?, ?, ?, ?)", ...row);
      }),
    endUnit: (unit, endedAt) =>
      database.transaction((db) => {
        db.run("INSERT INTO units VALUES (?, ?) ON CONFLICT (unit) DO NOTHING", unit, endedAt);
      }),
  };
}
