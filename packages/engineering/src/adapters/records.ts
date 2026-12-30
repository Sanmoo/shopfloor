import type { Clock } from "@factory/shared/clock";
import { documentRepository } from "@factory/shared/document-repository";
import type { Database, Step } from "@factory/shared/sqlite";
import { failuresTable, forget } from "@factory/shared/work-loop";
import type { ChangeRepository } from "../application/ports.ts";
import type { Change } from "../domain/change.ts";

/** `changes.id`: the unit. `repository`: in lower case, because GitHub does not tell the case apart. */
export const steps: readonly Step[] = [
  `${failuresTable}
   CREATE TABLE changes (
     id TEXT PRIMARY KEY,
     document TEXT NOT NULL,
     repository TEXT NOT NULL,
     branch TEXT NOT NULL,
     definition TEXT NOT NULL,
     ended_at TEXT,
     UNIQUE (repository, branch)
   ) STRICT;`,
];

const answer = { kind: "kept" };

export function changesIn(database: Database, clock: Clock): ChangeRepository {
  const changes = documentRepository<Change, never>({
    database,
    clock,
    table: "changes",
    columns: ({ repository, branch, asked, endedAt }) => ({
      repository: repository.toLowerCase(),
      branch,
      definition: asked.definition,
      ended_at: endedAt,
    }),
    // The module has no other records yet, so nobody calls it. The first one does not compile with this.
    apply: forget,
  });
  return {
    find: (unit) => changes.find(unit),
    isNameTaken: ({ repository, branch }) =>
      changes.where("repository = ? AND branch = ?", repository.toLowerCase(), branch).length > 0,
    create: (unit, aggregate) => void changes.create(unit, { aggregate, answer }),
    update: (unit, decide) =>
      void changes.update(unit, (current) => ({ aggregate: decide(current), answer })),
    damaged: () =>
      changes
        .where("TRUE")
        .filter((found) => "damaged" in found)
        .map(({ id }) => id),
  };
}
