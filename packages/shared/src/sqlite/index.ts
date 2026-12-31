import { randomUUID } from "node:crypto";
import { closeSync, existsSync, openSync } from "node:fs";
import {
  constants,
  DatabaseSync,
  type SQLInputValue,
  type SQLOutputValue,
  type StatementSync,
} from "node:sqlite";
import { pathToFileURL } from "node:url";

export type { SQLInputValue, SQLOutputValue }; // the others cannot import node:sqlite
export type Row = Record<string, SQLOutputValue>;
export type Reader = {
  one(sql: string, ...values: SQLInputValue[]): Row | undefined;
  all(sql: string, ...values: SQLInputValue[]): Row[];
};
export type Connection = Reader & { run(sql: string, ...values: SQLInputValue[]): number };
export type Step = string | ((db: Connection) => void);
export type Database = {
  /** Sees only what is confirmed, and cannot write. */
  read: Reader;
  /** The only way to write. Undoes everything when `work` throws. */
  transaction<T>(work: (db: Connection) => T extends Promise<unknown> ? never : T): T;
  close(): void;
};

/** With the same settings for everyone, and only if all of them hold. */
function connect(path: string, journal: "wal" | "memory"): DatabaseSync {
  using opening = new DisposableStack();
  const db = opening.use(new DatabaseSync(path, { limits: { attach: 0 } }));
  db.exec(`PRAGMA journal_mode = ${journal}; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON`);
  const settings = db.prepare(
    `SELECT sqlite_version() AS sqlite, journal_mode, synchronous, foreign_keys
       FROM pragma_journal_mode, pragma_synchronous, pragma_foreign_keys`,
  );
  const found: Row = { ...settings.get(), attach: db.limits.attach };
  const holds =
    String(found["sqlite"]).localeCompare("3.51.3", "en", { numeric: true }) >= 0 &&
    found["journal_mode"] === journal &&
    found["synchronous"] === 2 &&
    found["foreign_keys"] === 1 &&
    found["attach"] === 0;
  if (!holds) throw new Error(`${path}: a setting does not hold: ${JSON.stringify(found)}`);
  opening.move();
  return db;
}

// A PRAGMA could give the writing back to `read`, or change the version.
const onlyMechanism = new Set([
  constants.SQLITE_TRANSACTION,
  constants.SQLITE_SAVEPOINT,
  constants.SQLITE_PRAGMA,
]);
const refuseToModule = (action: number) =>
  onlyMechanism.has(action) ? constants.SQLITE_DENY : constants.SQLITE_OK;

type Prepare = (sql: string) => StatementSync;
const readerOf = (prepare: Prepare): Reader => ({
  one: (sql, ...values) => prepare(sql).get(...values),
  all: (sql, ...values) => prepare(sql).all(...values),
});

/** The loop asks the same questions again and again, and to prepare one takes longer than to answer it. */
function keeping(db: DatabaseSync): Prepare {
  const kept = new Map<string, StatementSync>();
  return (sql) => {
    // Of a closed one, `prepare` says so.
    const statement = (db.isOpen && kept.get(sql)) || db.prepare(sql);
    kept.set(sql, statement);
    return statement;
  };
}

function transact<T>(db: DatabaseSync, work: (connection: Connection) => T): T {
  db.exec("BEGIN IMMEDIATE");
  let isOpen = true;
  using ending = new DisposableStack();
  ending.defer(() => {
    isOpen = false;
    db.setAuthorizer(null);
    if (db.isTransaction) db.exec("ROLLBACK");
  });
  const current = () => {
    // SQLite itself may end it, as in `INSERT OR ROLLBACK` or with a full disk.
    if (!isOpen || !db.isTransaction) throw new Error("the transaction is over");
    return db;
  };
  db.setAuthorizer(refuseToModule);
  const result = work({
    ...readerOf((sql) => current().prepare(sql)),
    run: (sql, ...values) =>
      Number(
        current()
          .prepare(sql)
          .run(...values).changes,
      ),
  });
  db.setAuthorizer(null);
  db.exec("COMMIT");
  return result;
}

const versionOf = (db: DatabaseSync) =>
  Number(db.prepare("PRAGMA user_version").get()?.["user_version"]);

/** Runs the steps that are missing, all in one transaction. */
function apply(db: DatabaseSync, steps: readonly Step[]): void {
  const missing = steps.slice(versionOf(db));
  // Inside a transaction it would have no effect.
  db.exec("PRAGMA foreign_keys = OFF");
  transact(db, (connection) => {
    for (const step of missing) {
      // A step may have ended the transaction and hidden the failure.
      if (!db.isTransaction) throw new Error("the transaction is over");
      if (typeof step === "string") db.exec(step);
      else step(connection);
    }
    // From here on, who runs is the mechanism.
    db.setAuthorizer(null);
    const loose = connection.one(
      "SELECT name FROM pragma_table_list WHERE type = 'table' AND NOT strict AND name NOT GLOB 'sqlite_*'",
    );
    if (loose) throw new Error(`the table ${String(loose["name"])} is not STRICT`);
    const broken = connection.one("PRAGMA foreign_key_check");
    if (broken) throw new Error(`a foreign key of ${String(broken["table"])} points to nothing`);
    connection.run(`PRAGMA user_version = ${steps.length}`);
  });
}

function open(path: string, journal: "wal" | "memory", steps: readonly Step[]): Database {
  const version = databaseVersion(path);
  if (version !== steps.length) {
    throw new Error(`${path} is in version ${version}, and not ${steps.length}`);
  }
  using opening = new DisposableStack();
  const writer = opening.use(connect(path, journal));
  const reader = opening.use(connect(path, journal));
  reader.exec("PRAGMA query_only = ON");
  reader.setAuthorizer(refuseToModule);
  const connections = opening.move();
  return {
    read: readerOf(keeping(reader)),
    transaction: (work) => transact(writer, work),
    close: () => connections.dispose(),
  };
}

/** Only for new records. */
export function createDatabase(path: string, steps: readonly Step[]): void {
  closeSync(openSync(path, "wx", 0o600));
  using db = connect(path, "wal");
  apply(db, steps);
}

/** Only in an update of the Release. */
export function migrateDatabase(path: string, steps: readonly Step[]): void {
  const version = databaseVersion(path);
  if (version === 0 || version > steps.length) {
    throw new Error(`${path}: cannot migrate from version ${version} to ${steps.length}`);
  }
  using db = connect(path, "wal");
  apply(db, steps);
}

export function openDatabase(path: string, steps: readonly Step[]): Database {
  return open(path, "wal", steps);
}

/** How many steps were applied. */
export function databaseVersion(path: string): number {
  // Only to read, SQLite would leave two files next to it. When everything is already in the database, it does not need them.
  const isWhole = existsSync(path) && !existsSync(`${path}-wal`);
  const place = isWhole ? `${pathToFileURL(path).href}?immutable=1` : path;
  using db = new DatabaseSync(place, { readOnly: true });
  return versionOf(db);
}

/** Tests only. A database in memory, with the protections of openDatabase. `open` after `close` finds the same content, until `discard`. */
export type MemoryDatabase = { open(): Database; discard(): void };
export function memoryDatabase(steps: readonly Step[]): MemoryDatabase {
  const path = `file:${randomUUID()}?mode=memory&cache=shared`;
  const kept = connect(path, "memory");
  apply(kept, steps);
  return { open: () => open(path, "memory", steps), discard: () => kept.close() };
}
