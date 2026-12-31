import type { Clock } from "@factory/shared/clock";
import { documentRepository } from "@factory/shared/document-repository";
import type { ActivityRef, ToolAnswer, ToolCall } from "@factory/execution/api/types";
import type { Connection, Database, Step } from "@factory/shared/sqlite";
import { failuresTable } from "@factory/shared/work-loop";
import type {
  Answered,
  AnswerRecords,
  ChangeRepository,
  DeclarationRequest,
  Inspected,
  InspectionRequest,
  PreparationRequest,
  PreservationRequest,
  Ready,
  RepositoryRecords,
} from "../application/ports.ts";
import type { Change, Outcome } from "../domain/change.ts";
import { isOwing } from "../domain/episode.ts";
import type { PendingCopy } from "../domain/repository.ts";

/**
 * `changes.id`: the unit. `changes.repository`: in lower case, because GitHub does not tell the case apart.
 * `changes.is_owing`: 1 while another module still has to be told something.
 * `repositories.pending`: the first copy, in JSON, while it is still to be done.
 * `answers`: what was answered for good. `attempt`: the run, the position and the number, in JSON. `request`: what tells it apart in the attempt.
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
     is_owing INTEGER NOT NULL,
     UNIQUE (repository, branch)
   ) STRICT;
   CREATE TABLE repositories (
     number INTEGER PRIMARY KEY,
     node TEXT NOT NULL,
     name TEXT NOT NULL,
     pending TEXT
   ) STRICT;
   CREATE TABLE answers (
     unit TEXT NOT NULL,
     attempt TEXT NOT NULL,
     act TEXT NOT NULL,
     request TEXT NOT NULL,
     answer TEXT NOT NULL,
     PRIMARY KEY (unit, attempt, act, request)
   ) STRICT;`,
];

const answer = { kind: "kept" };

const attemptOf = ({ run, position, attempt }: ActivityRef) =>
  JSON.stringify([run, position, attempt]);
/** The columns that say which request it is. */
type Asked = readonly [unit: string, attempt: string, act: string, request: string];
const declarationKey = (request: DeclarationRequest): Asked => [
  request.unit,
  attemptOf(request),
  "effectiveDeclaration",
  String(request.request),
];
const preparationKey = (request: PreparationRequest): Asked => [
  request.unit,
  attemptOf(request),
  "prepare",
  request.sandbox,
];
const inspectionKey = (request: InspectionRequest): Asked => [
  request.unit,
  attemptOf(request),
  "inspect",
  String(request.delivery),
];
const preservationKey = (request: PreservationRequest): Asked => [
  request.unit,
  attemptOf(request),
  "preserve",
  String(request.cessation),
];
const toolKey = (request: ToolCall): Asked => [
  request.unit,
  attemptOf(request),
  "requestPreservation",
  request.call,
];
const keepAnswer = (db: Connection, key: Asked, given: unknown) =>
  db.run(
    "INSERT INTO answers (unit, attempt, act, request, answer) VALUES (?, ?, ?, ?, ?)",
    ...key,
    JSON.stringify(given),
  );

export function changesIn(database: Database, clock: Clock): ChangeRepository {
  const changes = documentRepository<Change, Answered & { readonly kind: "answered" }>({
    database,
    clock,
    table: "changes",
    columns: (change) => ({
      repository: change.repository.toLowerCase(),
      branch: change.branch,
      definition: change.asked.definition,
      ended_at: change.endedAt,
      is_owing: Number(isOwing(change)),
    }),
    apply(db, answered) {
      if ("ready" in answered) keepAnswer(db, preparationKey(answered.request), answered.ready);
      else if ("inspected" in answered)
        keepAnswer(db, inspectionKey(answered.request), answered.inspected);
      else if ("outcome" in answered)
        keepAnswer(db, preservationKey(answered.request), answered.outcome);
      else keepAnswer(db, toolKey(answered.request), answered.told);
    },
  });
  const readable = (condition: string) =>
    changes
      .where(condition)
      .flatMap((found) =>
        "damaged" in found ? [] : [{ unit: found.id, change: found.aggregate }],
      );
  return {
    find: (unit) => changes.find(unit),
    isNameTaken: ({ repository, branch }) =>
      changes.where("repository = ? AND branch = ?", repository.toLowerCase(), branch).length > 0,
    create: (unit, aggregate) => void changes.create(unit, { aggregate, answer }),
    update: (unit, decide, answered) =>
      void changes.update(unit, (current) => ({
        aggregate: decide(current),
        answer,
        records: answered ? [{ ...answered, kind: "answered" }] : [],
      })),
    owing: () => readable("is_owing = 1"),
    looking: () => readable("TRUE").filter(({ change }) => change.looks.length > 0),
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

export function answersIn(database: Database): AnswerRecords {
  function find(key: Asked): unknown {
    const row = database.read.one(
      "SELECT answer FROM answers WHERE unit = ? AND attempt = ? AND act = ? AND request = ?",
      ...key,
    );
    return row && JSON.parse(String(row["answer"]));
  }
  return {
    declaredIn: (request) =>
      (find(declarationKey(request)) as { commit: string } | undefined)?.commit,
    keepDeclared: (request, commit) =>
      database.transaction((db) => keepAnswer(db, declarationKey(request), { commit })),
    lastDeclaredIn({ unit, run, position, attempt }) {
      const row = database.read.one(
        `SELECT answer ->> 'commit' AS declared FROM answers
         WHERE unit = ? AND act = 'effectiveDeclaration'
           AND attempt ->> 0 = ? AND attempt ->> 1 = ? AND attempt ->> 2 <= ?
         ORDER BY attempt ->> 2 DESC, CAST(request AS INTEGER) DESC LIMIT 1`,
        unit,
        run,
        position,
        attempt,
      );
      return row && String(row["declared"]);
    },
    readyIn: (request) => find(preparationKey(request)) as Ready | undefined,
    inspectedIn: (request) => find(inspectionKey(request)) as Inspected | undefined,
    preservedIn: (request) => find(preservationKey(request)) as Outcome | undefined,
    toldIn: (request) => find(toolKey(request)) as ToolAnswer | undefined,
  };
}
