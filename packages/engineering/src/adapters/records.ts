import type { Clock } from "@factory/shared/clock";
import { documentRepository } from "@factory/shared/document-repository";
import type { Database, Step } from "@factory/shared/sqlite";
import { failuresTable, forget } from "@factory/shared/work-loop";
import type { ChangeRepository, RepositoryRecords } from "../application/ports.ts";
import type { Change } from "../domain/change.ts";
import type { PendingCopy } from "../domain/repository.ts";

/**
 * `changes.id`: the unit. `changes.repository`: in lower case, because GitHub does not tell the case apart.
 * `repositories.pending`: the first copy, in JSON, while it is still to be done.
 */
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
   ) STRICT;
   CREATE TABLE repositories (
     number INTEGER PRIMARY KEY,
     node TEXT NOT NULL,
     name TEXT NOT NULL,
     pending TEXT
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
    // No act on a Change has a record of the module yet, so nobody calls it. The first one does not compile with this.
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

export function repositoriesIn(database: Database): RepositoryRecords {
  return {
    find(number) {
      const row = database.read.one(
        "SELECT node, name, pending FROM repositories WHERE number = ?",
        number,
      );
      if (row === undefined) return undefined;
      const { node, name, pending } = row as { node: string; name: string; pending: string | null };
      return { number, node, name, pending: JSON.parse(pending ?? "null") as PendingCopy | null };
    },
    save({ number, node, name, pending }) {
      database.transaction((db) =>
        db.run(
          "INSERT OR REPLACE INTO repositories (number, node, name, pending) VALUES (?, ?, ?, ?)",
          number,
          node,
          name,
          pending && JSON.stringify(pending),
        ),
      );
    },
    pending: () =>
      database.read
        .all("SELECT number FROM repositories WHERE pending IS NOT NULL ORDER BY number")
        .map(({ number }) => Number(number)),
  };
}
