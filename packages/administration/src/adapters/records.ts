import { once, received, receiptsTable } from "@factory/shared/receipts";
import type { Connection, Database, Reader, Step } from "@factory/shared/sqlite";
import { failuresTable } from "@factory/shared/work-loop";
import type {
  Answer,
  Configurations,
  Conflict,
  Controls,
  Decision,
  Receipt,
  TechnicalRecord,
  TechnicalRecords,
} from "../application/ports.ts";
import type { Revision } from "../domain/configuration.ts";
import type { Control } from "../domain/control.ts";

/** `control.change`: the number of the last change. `stop_change`: the one that began the stop. `announcements.change`: the last one that the participant answered. */
export const steps: readonly Step[] = [
  `${receiptsTable} ${failuresTable}
   CREATE TABLE revisions (
     number INTEGER PRIMARY KEY,
     at TEXT NOT NULL,
     author TEXT NOT NULL,
     document TEXT NOT NULL
   ) STRICT;
   CREATE TABLE control (
     id INTEGER PRIMARY KEY CHECK (id = 1),
     stop TEXT NOT NULL CHECK (stop IN ('running', 'stopping', 'confirmed')),
     stop_change INTEGER,
     stopping_at TEXT,
     confirmed_at TEXT,
     started_at TEXT,
     epoch INTEGER NOT NULL,
     change INTEGER NOT NULL
   ) STRICT;
   INSERT INTO control (id, stop, epoch, change) VALUES (1, 'running', 1, 0);
   CREATE TABLE announcements (
     participant TEXT PRIMARY KEY,
     change INTEGER NOT NULL
   ) STRICT;`,
];

const newestFirst = "SELECT number, at, author, document FROM revisions ORDER BY number DESC";

const controlIn = (db: Reader) =>
  db.one("SELECT stop, started_at AS startedAt, epoch FROM control") as Control;

function save(db: Connection, record: TechnicalRecord): number {
  switch (record.kind) {
    case "change":
      return db.run("UPDATE control SET change = change + 1");
  }
}

export function recordsIn(database: Database): {
  readonly configurations: Configurations;
  readonly records: TechnicalRecords;
  readonly controls: Controls;
} {
  const { read } = database;
  /** One transaction: what `work` does, and the receipt. */
  const commit = <A extends Answer>(receipt: Receipt, work: (db: Connection) => A) =>
    database.transaction<Answer>((db) => once(db, receipt, () => work(db))) as A | Conflict;

  return {
    configurations: {
      find: () => read.one(`${newestFirst} LIMIT 1`) as Revision | undefined,
      all: () => read.all(newestFirst) as Revision[],
      create: ({ aggregate, answer, records }, receipt) =>
        commit(receipt, (db) => {
          const { number, at, author, document } = aggregate;
          const sql = "INSERT INTO revisions (number, at, author, document) VALUES (?, ?, ?, ?)";
          db.run(sql, number, at, author, document);
          for (const record of records) save(db, record);
          return answer;
        }),
    },
    records: {
      received: (receipt) => received(read, receipt),
      keep: (receipt, answer) => commit(receipt, () => answer),
    },
    controls: {
      find: () => controlIn(read),
      update: <A extends Answer>(decide: (current: Control) => Decision<Control, A>) =>
        database.transaction<Answer>((db) => {
          const { aggregate, answer, records } = decide(controlIn(db));
          const { stop, startedAt, epoch } = aggregate;
          db.run("UPDATE control SET stop = ?, started_at = ?, epoch = ?", stop, startedAt, epoch);
          for (const record of records) save(db, record);
          return answer;
        }) as A,
    },
  };
}
