import type { Clock } from "../clock/index.ts";
import { once, type Receipt } from "../receipts/index.ts";
import type { Connection, Database, Reader, Row, SQLInputValue } from "../sqlite/index.ts";
import { forget, renew } from "../work-loop/index.ts";

type Answer = { readonly kind: string };
type Conflict = { readonly kind: "conflict" };
/** Applied here, through `work-loop`. The other records are of the module. */
export type LoopRecord =
  | { readonly kind: "renew"; readonly object: string; readonly operation: string }
  | { readonly kind: "forget"; readonly object: string };
export type Decided<Aggregate, A extends Answer, Own> = {
  readonly aggregate: Aggregate;
  readonly answer: A;
  readonly records?: readonly (Own | LoopRecord)[];
};
export type DocumentRepository<Aggregate, Own> = {
  /** Throws an Error named `DamagedDocument` when the document cannot be read. */
  find(id: string): Aggregate | undefined;
  /** One transaction. Throws if it already exists. */
  create<A extends Answer>(id: string, decision: Decided<Aggregate, A, Own>): A;
  create<A extends Answer>(
    id: string,
    decision: Decided<Aggregate, A, Own>,
    receipt: Receipt,
  ): A | Conflict;
  /** One transaction: loads, applies `decide`, saves. Throws if it does not exist. */
  update<A extends Answer>(
    id: string,
    decide: (current: Aggregate) => Decided<Aggregate, A, Own>,
  ): A;
  update<A extends Answer>(
    id: string,
    decide: (current: Aggregate) => Decided<Aggregate, A, Own>,
    receipt: Receipt,
  ): A | Conflict;
  /** For the searches the module composes. Never throws because of a document. */
  where(
    condition: string,
    ...values: SQLInputValue[]
  ): readonly ({ readonly id: string } & (
    | { readonly aggregate: Aggregate }
    | { readonly damaged: true }
  ))[];
};

export function documentRepository<Aggregate, Own extends { readonly kind: string }>(deps: {
  database: Database;
  clock: Clock;
  table: string; // has `id TEXT PRIMARY KEY`, `document TEXT NOT NULL` and the columns below
  columns(aggregate: Aggregate): Readonly<Record<string, SQLInputValue>>;
  apply(db: Connection, record: Own, id: string): void; // the records of the module
}): DocumentRepository<Aggregate, Own> {
  const { database, clock, table } = deps;

  function parse({ id, document }: Row): Aggregate {
    try {
      return JSON.parse(String(document)) as Aggregate;
    } catch (cause) {
      const error = new Error(`${table}: the document of ${String(id)} cannot be read`, { cause });
      error.name = "DamagedDocument";
      throw error;
    }
  }

  function load(db: Reader, id: string): Aggregate | undefined {
    const row = db.one(`SELECT id, document FROM ${table} WHERE id = ?`, id);
    return row && parse(row);
  }

  const rowOf = (id: string, aggregate: Aggregate) => ({
    ...deps.columns(aggregate),
    id,
    document: JSON.stringify(aggregate),
  });

  function insert(db: Connection, id: string, aggregate: Aggregate): void {
    const row = rowOf(id, aggregate);
    const names = Object.keys(row);
    const places = names.map(() => "?");
    db.run(
      `INSERT INTO ${table} (${names.join()}) VALUES (${places.join()})`,
      ...Object.values(row),
    );
  }

  function replace(db: Connection, id: string, aggregate: Aggregate): void {
    const row = rowOf(id, aggregate);
    const changes = Object.keys(row).map((name) => `${name} = ?`);
    db.run(`UPDATE ${table} SET ${changes.join()} WHERE id = ?`, ...Object.values(row), id);
  }

  function applyRecord(db: Connection, record: Own | LoopRecord, id: string): void {
    const ofLoop = record as LoopRecord;
    if (ofLoop.kind === "renew") renew(db, clock.now(), ofLoop.object, ofLoop.operation);
    else if (ofLoop.kind === "forget") forget(db, ofLoop.object);
    else deps.apply(db, record as Own, id);
  }

  /** In one transaction, what `save` does, the records and the receipt. */
  function commit<A extends Answer>(
    id: string,
    receipt: Receipt | undefined,
    save: (db: Connection) => Decided<Aggregate, A, Own>,
  ): A {
    // Only who gives a receipt may get a conflict instead of an A, as the overloads say.
    return database.transaction<Answer>((db) => {
      const work = () => {
        const { answer, records = [] } = save(db);
        for (const record of records) applyRecord(db, record, id);
        return answer;
      };
      return receipt ? once(db, receipt, work) : work();
    }) as A;
  }

  return {
    find: (id) => load(database.read, id),
    create: <A extends Answer>(
      id: string,
      decision: Decided<Aggregate, A, Own>,
      receipt?: Receipt,
    ) =>
      commit(id, receipt, (db) => {
        insert(db, id, decision.aggregate);
        return decision;
      }),
    update: <A extends Answer>(
      id: string,
      decide: (current: Aggregate) => Decided<Aggregate, A, Own>,
      receipt?: Receipt,
    ) =>
      commit(id, receipt, (db) => {
        const current = load(db, id);
        if (current === undefined) throw new Error(`${table}: ${id} does not exist`);
        const decision = decide(current);
        replace(db, id, decision.aggregate);
        return decision;
      }),
    where: (condition, ...values) =>
      database.read
        .all(`SELECT id, document FROM ${table} WHERE ${condition}`, ...values)
        .map((row) => {
          const id = String(row["id"]);
          try {
            return { id, aggregate: parse(row) };
          } catch {
            // Who reads this one with `find` gets the reason.
            return { id, damaged: true };
          }
        }),
  };
}
