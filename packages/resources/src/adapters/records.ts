import type { Clock } from "@factory/shared/clock";
import { documentRepository } from "@factory/shared/document-repository";
import { once, receiptsTable } from "@factory/shared/receipts";
import type { Database, Reader, SQLInputValue, Step } from "@factory/shared/sqlite";
import { failuresTable, forget } from "@factory/shared/work-loop";
import type {
  Answer,
  ExecutionCapacityRepository,
  GrantRepository,
  ImageRepository,
  Receipt,
  Receipts,
  Repository,
  ResourceRepository,
} from "../application/repositories.ts";
import { objectOfImage } from "../application/image-work.ts";
import { objectOf, objectOfSlot } from "../application/resource-work.ts";
import { isPending } from "../domain/ending.ts";
import type { Allocation, Decision, ExecutionCapacity } from "../domain/execution-capacity.ts";
import type { Grant } from "../domain/grant.ts";
import type { Image } from "../domain/image.ts";
import { isUnsettled } from "../domain/preparation.ts";
import { isOpen, type Resource } from "../domain/resource.ts";

/**
 * `installation.mark`: 12 hexadecimal digits, drawn when the records are born. In the name of everything that is created in a provider.
 * `resources.used_at`: when the instance was created, if a work uses it. null: it was not, or it is auxiliary.
 */
export const steps: readonly Step[] = [
  `${failuresTable} ${receiptsTable}
   CREATE TABLE installation (
     id INTEGER PRIMARY KEY CHECK (id = 1),
     mark TEXT NOT NULL
   ) STRICT;
   INSERT INTO installation VALUES (1, lower(hex(randomblob(6))));
   CREATE TABLE allocations (
     id TEXT PRIMARY KEY,
     owner_type TEXT NOT NULL,
     owner_unit TEXT NOT NULL,
     provider TEXT,
     state TEXT NOT NULL CHECK (state IN ('granted', 'ending', 'ended')),
     since TEXT NOT NULL,
     CHECK (state = 'ended' OR provider IS NOT NULL)
   ) STRICT;
   CREATE UNIQUE INDEX one_allocation_in_force ON allocations (owner_type, owner_unit)
     WHERE state <> 'ended';
   CREATE TABLE images (
     id TEXT PRIMARY KEY,
     document TEXT NOT NULL,
     is_pending INTEGER NOT NULL
   ) STRICT;
   CREATE TABLE resources (
     id TEXT PRIMARY KEY,
     document TEXT NOT NULL,
     request TEXT UNIQUE,
     owner_type TEXT NOT NULL,
     owner_unit TEXT NOT NULL,
     slot TEXT NOT NULL,
     image TEXT NOT NULL,
     preparation INTEGER NOT NULL,
     instance TEXT,
     used_at TEXT,
     is_open INTEGER NOT NULL,
     is_pending INTEGER NOT NULL
   ) STRICT;
   CREATE UNIQUE INDEX one_open_resource ON resources (owner_type, owner_unit)
     WHERE is_open = 1;
   CREATE TABLE grants (
     id TEXT PRIMARY KEY,
     document TEXT NOT NULL,
     is_open INTEGER NOT NULL
   ) STRICT;`,
];

function capacityIn(db: Reader, id: string): ExecutionCapacity {
  const rows = db.all(
    `SELECT id, owner_type AS type, owner_unit AS unit, provider, state, since
       FROM allocations
      WHERE state <> 'ended' OR id = ?`,
    id,
  ) as (Omit<Allocation, "owner"> & Allocation["owner"])[];
  return rows.map(({ type, unit, ...allocation }) => ({ ...allocation, owner: { type, unit } }));
}

export function executionCapacityIn(database: Database): ExecutionCapacityRepository {
  return {
    find: (id) => capacityIn(database.read, id),
    // No allocation has this identity: only the ones in force are left.
    inForce: () =>
      capacityIn(database.read, "") as ReturnType<ExecutionCapacityRepository["inForce"]>,
    ending: () =>
      database.read
        .all("SELECT id FROM allocations WHERE state = 'ending'")
        .map(({ id }) => String(id)),
    update: <A extends Answer>(id: string, decide: (current: ExecutionCapacity) => Decision<A>) =>
      database.transaction<Answer>((db) => {
        const { allocation, answer } = decide(capacityIn(db, id));
        if (allocation) {
          const { owner, provider, state, since } = allocation;
          db.run(
            `INSERT INTO allocations VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT (id) DO UPDATE SET state = excluded.state, since = excluded.since`,
            allocation.id,
            owner.type,
            owner.unit,
            provider,
            state,
            since,
          );
          if (state === "ended") forget(db, objectOfSlot(allocation.id));
        }
        return answer;
      }) as A,
  };
}

export const markIn = (database: Database): string =>
  String(database.read.one("SELECT mark FROM installation")!["mark"]);

export const receiptsIn = (database: Database): Receipts => ({
  keep: <A extends Answer>(receipt: Receipt, answer: A) =>
    database.transaction<Answer>((db) => once(db, receipt, () => answer)) as
      | A
      | { kind: "conflict" },
});

function documentsIn<Aggregate>(
  database: Database,
  clock: Clock,
  table: string,
  columns: (aggregate: Aggregate) => Readonly<Record<string, SQLInputValue>>,
) {
  // The module has no other records yet, so nobody calls `apply`. The first one does not compile with this.
  const documents = documentRepository<Aggregate, never>({
    database,
    clock,
    table,
    columns,
    apply: forget,
  });
  return { ...documents, all: () => documents.where("TRUE ORDER BY rowid") };
}

/** The documents of the work loop. `object`: the name that one has there. */
function pendingDocumentsIn<Aggregate>(
  database: Database,
  clock: Clock,
  table: string,
  object: (id: string) => string,
  isPending: (aggregate: Aggregate) => boolean,
  columns: (aggregate: Aggregate) => Readonly<Record<string, SQLInputValue>>,
) {
  const documents = documentsIn<Aggregate>(database, clock, table, (aggregate) => ({
    ...columns(aggregate),
    is_pending: Number(isPending(aggregate)),
  }));
  const repository: Repository<Aggregate> = {
    ...documents,
    update: (id, decide) =>
      documents.update(id, (current) => {
        const decided = decide(current);
        // With nothing left to do, what failed before does not matter any more.
        const records = isPending(decided.aggregate)
          ? []
          : [{ kind: "forget", object: object(id) } as const];
        return { ...decided, records };
      }),
  };
  return {
    documents,
    ...repository,
    pending: () =>
      database.read.all(`SELECT id FROM ${table} WHERE is_pending = 1`).map(({ id }) => String(id)),
  };
}

export const imagesIn = (database: Database, clock: Clock): ImageRepository =>
  pendingDocumentsIn<Image>(database, clock, "images", objectOfImage, isUnsettled, () => ({}));

/** The column says it, and so it holds for a damaged one too. */
const areOpen = "is_open = 1 ORDER BY rowid";

export function grantsIn(database: Database, clock: Clock): GrantRepository {
  const documents = documentsIn<Grant>(database, clock, "grants", ({ isOpen }) => ({
    is_open: Number(isOpen),
  }));
  return { ...documents, open: () => documents.where(areOpen) };
}

const usedAt = ({ auxiliary, instance, creation }: Resource) =>
  auxiliary === null && instance !== null && creation ? creation.at : null;

export function resourcesIn(database: Database, clock: Clock): ResourceRepository {
  const { read } = database;
  const { documents, ...resources } = pendingDocumentsIn<Resource>(
    database,
    clock,
    "resources",
    objectOf,
    isPending,
    (resource) => ({
      request: resource.request.id,
      owner_type: resource.request.owner.type,
      owner_unit: resource.request.owner.unit,
      slot: resource.request.slot,
      image: resource.request.image.image,
      preparation: resource.request.image.preparation,
      instance: resource.instance,
      used_at: usedAt(resource),
      is_open: Number(isOpen(resource)),
    }),
  );
  return {
    ...resources,
    ofRequest(request) {
      const found = read.one("SELECT id FROM resources WHERE request = ?", request);
      return found && resources.find(String(found["id"]));
    },
    ofSlot: (slot) =>
      read
        .all("SELECT id FROM resources WHERE slot = ?", slot)
        .map(({ id }) => resources.find(String(id))!),
    open: () => documents.where(areOpen),
    inSlot: (slot) => documents.where("slot = ?", slot),
    ofOwner: ({ type, unit }) =>
      read
        .all("SELECT id FROM resources WHERE owner_type = ? AND owner_unit = ?", type, unit)
        .map(({ id }) => resources.find(String(id))!),
    instances: () =>
      read
        .all("SELECT instance FROM resources WHERE instance IS NOT NULL")
        .map(({ instance }) => String(instance)),
    hasOpen: ({ type, unit }) =>
      read.one(
        "SELECT id FROM resources WHERE is_open = 1 AND owner_type = ? AND owner_unit = ?",
        type,
        unit,
      ) !== undefined,
    has: (id) => read.one("SELECT id FROM resources WHERE id = ?", id) !== undefined,
    uses: () =>
      read
        .all(
          `SELECT image, preparation, max(used_at) AS lastUsedAt, max(is_open) AS isInUse
             FROM resources
            GROUP BY image, preparation`,
        )
        .map((row) => {
          const { image, preparation, lastUsedAt, isInUse } = row as {
            image: string;
            preparation: number;
            lastUsedAt: string | null;
            isInUse: number;
          };
          return { image, preparation, lastUsedAt, isInUse: isInUse === 1 };
        }),
    obey: (id, decide, receipt) => documents.update(id, decide, receipt),
  };
}
