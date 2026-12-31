import { type Clock, textOf } from "@factory/shared/clock";
import { documentRepository, type LoopRecord } from "@factory/shared/document-repository";
import { received, receiptsTable } from "@factory/shared/receipts";
import type { Connection, Database, SQLInputValue, Step } from "@factory/shared/sqlite";
import { failuresTable } from "@factory/shared/work-loop";
import type {
  Call,
  FoundRun,
  ReceivedAct,
  RunRecord,
  RunRepository,
  TechnicalRecords,
} from "../application/ports.ts";
import type { ModelOfAccount, Quota } from "../domain/quota.ts";
import { firstLevel, type LevelOrder, type ReserveOrder } from "../domain/orders.ts";
import type { Run } from "../domain/run.ts";

/** `runs.owes_event`: somebody did not confirm it yet. `runs.has_open_invocation`: one whose process, or a tool that it called, was not proved to have stopped. `restriction`: one row, or none while nobody asked the Installation. 1: it withheld it. `early_…`: what was set for a run that did not start yet. `units`: only the ones that ended. */
export const steps: readonly Step[] = [
  `${failuresTable}
   ${receiptsTable}
   CREATE TABLE runs (
     id TEXT PRIMARY KEY,
     document TEXT NOT NULL,
     unit TEXT NOT NULL,
     is_final INTEGER NOT NULL CHECK (is_final IN (0, 1)),
     owes_event INTEGER NOT NULL CHECK (owes_event IN (0, 1)),
     has_open_invocation INTEGER NOT NULL CHECK (has_open_invocation IN (0, 1))
   ) STRICT;
   CREATE UNIQUE INDEX open_runs ON runs (unit) WHERE is_final = 0;
   CREATE INDEX owing_runs ON runs (id) WHERE owes_event = 1;
   CREATE TABLE calls (
     invocation TEXT NOT NULL,
     number INTEGER NOT NULL,
     delegation TEXT,
     tool TEXT NOT NULL,
     started_at TEXT NOT NULL,
     ended_at TEXT,
     may_run INTEGER NOT NULL CHECK (may_run IN (0, 1)),
     PRIMARY KEY (invocation, number)
   ) STRICT;
   CREATE TABLE counted_messages (
     session TEXT NOT NULL,
     id TEXT NOT NULL,
     PRIMARY KEY (session, id)
   ) STRICT;
   CREATE TABLE model_quotas (
     provider TEXT NOT NULL,
     credential TEXT NOT NULL,
     model TEXT NOT NULL,
     failed_at TEXT NOT NULL,
     until TEXT NOT NULL,
     PRIMARY KEY (provider, credential, model)
   ) STRICT;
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
type OwnRecord = Exclude<RunRecord, LoopRecord>;

function keepQuota(
  db: Connection,
  { provider, credential, model, failedAt, until }: ModelOfAccount & Quota,
): void {
  const row = [provider, credential, model, failedAt, until];
  db.run("INSERT OR REPLACE INTO model_quotas VALUES (?, ?, ?, ?, ?)", ...row);
}

function apply(db: Connection, record: OwnRecord): void {
  switch (record.kind) {
    case "call-started": {
      const { invocation, number, delegation, tool, at } = record;
      const row = [invocation, number, delegation, tool, at];
      db.run("INSERT INTO calls VALUES (?, ?, ?, ?, ?, NULL, 1)", ...row);
      break;
    }
    case "call-ended":
      db.run(
        "UPDATE calls SET ended_at = ?, may_run = ? WHERE invocation = ? AND number = ?",
        record.at,
        record.mayRun ? 1 : 0,
        record.invocation,
        record.number,
      );
      break;
    case "quota":
      keepQuota(db, record);
      break;
    case "message-counted":
      db.run("INSERT INTO counted_messages VALUES (?, ?)", record.session, record.id);
  }
}

export function runsIn(database: Database, clock: Clock): RunRepository {
  const { read } = database;
  const runs = documentRepository<Run, OwnRecord>({
    database,
    clock,
    table: "runs",
    columns: ({ request, outcome, owed, invocations }) => ({
      unit: request.unit,
      is_final: outcome === null ? 0 : 1,
      owes_event: owed.length > 0 ? 1 : 0,
      has_open_invocation: invocations.some(({ endedAt }) => endedAt === null) ? 1 : 0,
    }),
    apply,
  });
  function restriction() {
    const row = read.one("SELECT start, finish FROM restriction");
    return { start: row?.["start"] === 1, finish: row?.["finish"] === 1 };
  }
  const found = (condition: string, ...values: SQLInputValue[]): readonly FoundRun[] =>
    runs
      .where(condition, ...values)
      .map((each) =>
        "damaged" in each ? { id: each.id, damaged: true } : { id: each.id, run: each.aggregate },
      );
  const receiptOf = ({ id, name, input }: ReceivedAct) => ({
    id,
    at: textOf(clock.now()),
    author: null,
    act: name,
    input,
  });
  return {
    find: (run) => runs.find(run),
    look: (run) => found("id = ?", run)[0],
    // Nothing is ever erased: the row numbers are in the order of the starts.
    ofUnit: (unit) => found("unit = ? ORDER BY rowid", unit),
    openOf: (unit) => found("unit = ? AND is_final = 0", unit)[0]?.id,
    create: (run, aggregate) => void runs.create(run, { aggregate, answer }),
    update: (run, decide, records = []) =>
      void runs.update(run, (current) => ({
        aggregate: decide(current, restriction()),
        answer,
        records,
      })),
    act: (run, act, decide) =>
      runs.update(
        run,
        (current) => {
          const { run: aggregate, ...decided } = decide(current);
          return { aggregate, ...decided };
        },
        receiptOf(act),
      ),
    answered: (act) => received(read, receiptOf(act)),
    restriction,
    open: () => found("is_final = 0"),
    acting: () => found("has_open_invocation = 1"),
    owing: () => found("owes_event = 1"),
    unsettled: () => found("is_final = 0 OR owes_event = 1 OR has_open_invocation = 1"),
    all: () => found("TRUE"),
    citing: (text) => found("instr(document, ?) > 0", text),
    damaged: () =>
      read
        .all("SELECT id AS run, unit FROM runs WHERE NOT json_valid(document)")
        .map((row) => row as ReturnType<RunRepository["damaged"]>[number]),
    callsOf: (invocation) =>
      read
        .all(
          `SELECT number, delegation, tool, ended_at AS endedAt, may_run AS mayRun
             FROM calls WHERE invocation = ? ORDER BY number`,
          invocation,
        )
        .map((row) => ({ ...row, mayRun: row["mayRun"] === 1 }) as Call),
    uncounted(messages) {
      const each = new Map(messages.map((one) => [JSON.stringify([one.session, one.id]), one]));
      const sql = "SELECT id FROM counted_messages WHERE session = ? AND id = ?";
      return [...each.values()].filter(({ session, id }) => !read.one(sql, session, id));
    },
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
    restrict: ({ start, finish }) =>
      database.transaction((db) => {
        const row = [start ? 1 : 0, finish ? 1 : 0];
        db.run("INSERT OR REPLACE INTO restriction VALUES (1, ?, ?)", ...row);
      }),
    quota({ provider, credential, model }) {
      const sql = `SELECT failed_at AS failedAt, until FROM model_quotas
                    WHERE provider = ? AND credential = ? AND model = ?`;
      return read.one(sql, provider, credential, model) as Quota | undefined;
    },
    keepQuota: (model, quota) =>
      database.transaction((db) => keepQuota(db, { ...model, ...quota })),
    endUnit: (unit, endedAt) =>
      database.transaction((db) => {
        db.run("INSERT INTO units VALUES (?, ?) ON CONFLICT (unit) DO NOTHING", unit, endedAt);
      }),
  };
}
