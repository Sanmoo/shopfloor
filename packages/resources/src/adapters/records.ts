import type { Database, Reader, Step } from "@factory/shared/sqlite";
import type { Answer, ExecutionCapacityRepository } from "../application/repositories.ts";
import type { Allocation, Decision, ExecutionCapacity } from "../domain/execution-capacity.ts";

/** `installation.mark`: 12 hexadecimal digits, drawn when the records are born. In the name of everything that is created in a provider. */
export const steps: readonly Step[] = [
  `CREATE TABLE installation (
     id INTEGER PRIMARY KEY CHECK (id = 1),
     mark TEXT NOT NULL
   ) STRICT;
   INSERT INTO installation VALUES (1, lower(hex(randomblob(6))));
   CREATE TABLE allocations (
     id TEXT PRIMARY KEY,
     owner_type TEXT NOT NULL,
     owner_unit TEXT NOT NULL,
     provider TEXT,
     state TEXT NOT NULL CHECK (state IN ('granted', 'ended')),
     CHECK (state = 'ended' OR provider IS NOT NULL)
   ) STRICT;
   CREATE UNIQUE INDEX one_allocation_in_force ON allocations (owner_type, owner_unit)
     WHERE state <> 'ended';`,
];

function capacityIn(db: Reader, id: string): ExecutionCapacity {
  const rows = db.all(
    `SELECT id, owner_type AS type, owner_unit AS unit, provider, state
       FROM allocations
      WHERE state <> 'ended' OR id = ?`,
    id,
  ) as (Omit<Allocation, "owner"> & Allocation["owner"])[];
  return rows.map(({ type, unit, ...allocation }) => ({ ...allocation, owner: { type, unit } }));
}

export function executionCapacityIn(database: Database): ExecutionCapacityRepository {
  return {
    find: (id) => capacityIn(database.read, id),
    update: <A extends Answer>(id: string, decide: (current: ExecutionCapacity) => Decision<A>) =>
      database.transaction<Answer>((db) => {
        const { allocation, answer } = decide(capacityIn(db, id));
        if (allocation) {
          const { owner, provider, state } = allocation;
          db.run(
            `INSERT INTO allocations VALUES (?, ?, ?, ?, ?)
               ON CONFLICT (id) DO UPDATE SET state = excluded.state`,
            allocation.id,
            owner.type,
            owner.unit,
            provider,
            state,
          );
        }
        return answer;
      }) as A,
  };
}
