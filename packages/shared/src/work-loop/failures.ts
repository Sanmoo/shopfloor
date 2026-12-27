import type { Connection, Database, Reader } from "../sqlite/index.ts";

export type Failure = {
  object: string;
  operation: string;
  times: number;
  firstAt: string;
  nextAt: string;
  message: string;
  exhausted: boolean;
};

// The first failure, and the five repetitions.
const isExhausted = "times > 5";

/** To tell the module about an exhausted failure is an operation of the loop, which may fail too. */
export const noticeOf = (operation: string): string => `${operation}/exhausted`;

export const textOf = (instant: Temporal.Instant): string =>
  instant.toString({ fractionalSecondDigits: 3 });

function select(db: Reader, condition: string, ...values: string[]): Failure[] {
  const rows = db.all(
    `SELECT object, operation, times, first_at AS firstAt, next_at AS nextAt, message,
            ${isExhausted} AS exhausted
       FROM failures WHERE ${condition}`,
    ...values,
  );
  return rows.map((row) => ({ ...row, exhausted: row["exhausted"] === 1 }) as Failure);
}

export function failures(database: Database): Failure[] {
  return select(database.read, "operation NOT LIKE ?", noticeOf("%"));
}

/** Also the ones of telling the module, which are only of the loop. */
export function allFailures(database: Database): Failure[] {
  return select(database.read, "TRUE");
}

export function findFailure(db: Database, object: string, operation: string): Failure | undefined {
  return select(db.read, "object = ? AND operation = ?", object, operation)[0];
}

/** The exhausted ones whose last failure the module does not know yet. */
export function untoldFailures({ read }: Database): Failure[] {
  return select(read, `${isExhausted} AND NOT told AND operation NOT LIKE ?`, noticeOf("%"));
}

export function saveFailure(database: Database, failure: Omit<Failure, "exhausted">): void {
  const { object, operation, times, firstAt, nextAt, message } = failure;
  database.transaction((db) =>
    db.run(
      `INSERT INTO failures (object, operation, times, first_at, next_at, message)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT DO UPDATE
       SET times = excluded.times, next_at = excluded.next_at, message = excluded.message, told = 0`,
      object,
      operation,
      times,
      firstAt,
      nextAt,
      message,
    ),
  );
}

export function postpone(database: Database, { object, operation }: Failure, nextAt: string): void {
  const sql = "UPDATE failures SET next_at = ? WHERE object = ? AND operation = ?";
  database.transaction((db) => db.run(sql, nextAt, object, operation));
}

/** Only of the failure that was told: there may be another one since. */
export function markTold(database: Database, { object, operation, times }: Failure): void {
  const sql = "UPDATE failures SET told = 1 WHERE object = ? AND operation = ? AND times = ?";
  database.transaction((db) => {
    db.run(sql, object, operation, times);
    db.run("DELETE FROM failures WHERE object = ? AND operation = ?", object, noticeOf(operation));
  });
}

export function eraseFailure(database: Database, object: string, operation: string): void {
  if (findFailure(database, object, operation) === undefined) return;
  const sql = "DELETE FROM failures WHERE object = ? AND operation IN (?, ?)";
  database.transaction((db) => db.run(sql, object, operation, noticeOf(operation)));
}

/** In the transaction of the act: a new series, now, with the same identity of the failure. */
export function renew(
  db: Connection,
  now: Temporal.Instant,
  object: string,
  operation: string,
): void {
  const sql = "UPDATE failures SET times = 0, next_at = ? WHERE object = ? AND operation = ?";
  db.run(sql, textOf(now), object, operation);
}

/** In the transaction that ends the object. */
export function forget(db: Connection, object: string): void {
  db.run("DELETE FROM failures WHERE object = ?", object);
}

/** SQL of the table, for the first step of each module that has a loop. */
export const failuresTable: string = `
  CREATE TABLE failures (
    object TEXT NOT NULL,
    operation TEXT NOT NULL,
    times INTEGER NOT NULL,
    first_at TEXT NOT NULL,
    next_at TEXT NOT NULL,
    message TEXT NOT NULL,
    told INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (object, operation)
  ) STRICT;
`;
