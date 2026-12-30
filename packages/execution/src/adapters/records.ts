import type { Clock } from "@factory/shared/clock";
import { documentRepository } from "@factory/shared/document-repository";
import type { Database, Step } from "@factory/shared/sqlite";
import { forget } from "@factory/shared/work-loop";
import type { RunRepository, TechnicalRecords } from "../application/ports.ts";
import { firstLevel, type LevelOrder, type ReserveOrder } from "../domain/orders.ts";
import type { Run } from "../domain/run.ts";

/** `restriction`: one row, or none while nobody asked the Installation. 1: it withheld it. `early_…`: what was set for a run that did not start yet. `units`: only the ones that ended. */
export const steps: readonly Step[] = [
  `CREATE TABLE runs (
     id TEXT PRIMARY KEY,
     document TEXT NOT NULL,
     unit TEXT NOT NULL,
     is_final INTEGER NOT NULL CHECK (is_final IN (0, 1))
   ) STRICT;
   CREATE UNIQUE INDEX open_runs ON runs (unit) WHERE is_final = 0;
   CREATE TABLE restriction (
     id INTEGER PRIMARY KEY CHECK (id = 1),
     start INTEGER NOT NULL CHECK (start IN (0, 1)),
     finish INTEGER NOT NULL CHECK (finish IN (0, 1))
   ) STRICT;
   CREATE TABLE early_levels (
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

const answer = { kind: "kept" };

export function runsIn(database: Database, clock: Clock): RunRepository {
  const runs = documentRepository<Run, never>({
    database,
    clock,
    table: "runs",
    columns: ({ request, outcome }) => ({
      unit: request.unit,
      is_final: outcome === null ? 0 : 1,
    }),
    // The module has no other records of a run yet, so nobody calls it. The first one does not compile with this.
    apply: forget,
  });
  function restriction() {
    const row = database.read.one("SELECT start, finish FROM restriction");
    return { start: row?.["start"] === 1, finish: row?.["finish"] === 1 };
  }
  return {
    find: (run) => runs.find(run),
    openOf: (unit) => runs.where("unit = ? AND is_final = 0", unit)[0]?.id,
    create: (run, aggregate) => void runs.create(run, { aggregate, answer }),
    update: (run, decide) =>
      void runs.update(run, (current) => ({ aggregate: decide(current, restriction()), answer })),
  };
}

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
