import type { Clock } from "@factory/shared/clock";
import { documentRepository } from "@factory/shared/document-repository";
import type { ActivityRef, ToolAnswer, ToolCall } from "@factory/execution/api/types";
import type { Connection, Database, Step } from "@factory/shared/sqlite";
import { failuresTable, forget } from "@factory/shared/work-loop";
import type {
  Answered,
  AnswerRecords,
  ChangeRepository,
  CommentRepository,
  CycleRecords,
  DeclarationRequest,
  Inspected,
  InspectionRequest,
  OwnPullRequestRepository,
  PreparationRequest,
  PreservationRequest,
  PublicationRepository,
  Ready,
  RepositoryRecords,
} from "../application/ports.ts";
import { type Cycle, type Followed, noCycle } from "../domain/cycle.ts";
import type { Change, Outcome } from "../domain/change.ts";
import { type Comment, objectOf as commentOf } from "../domain/comment.ts";
import { isOwing } from "../domain/episode.ts";
import { type Merge, objectOf as mergeOf } from "../domain/merge.ts";
import type { OwnPullRequest } from "../domain/own-pull-request.ts";
import {
  isGoingOn,
  isOwing as owesAnswer,
  objectOf,
  type Publication,
  publicationId,
} from "../domain/publication.ts";
import type { PendingCopy } from "../domain/repository.ts";

/**
 * `changes.id`: the unit. `changes.repository`: in lower case, because GitHub does not tell the case apart.
 * `changes.is_owing`: 1 while another module still has to be told something.
 * `publications.is_open`: 1 while GitHub still has to receive something, or to say whether it did.
 * `publications.is_owing`: 1 while Execution still has to be told an answer.
 * `pull_requests.id`: the unit. `pull_requests.node`: null while there is only a branch.
 * `pull_requests.integration`: null while nobody merged it. Then, `undetermined`, `untold` or `told`.
 * `comments.id`: the unit. `comments.rest`: null while there may be something to write, even after the end of the unit. Then, `with-outcome` or `without-outcome`, of the merge.
 * `cycle`: at most one line. `trouble`, `apart` and `division`: in JSON.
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
   CREATE TABLE publications (
     id TEXT PRIMARY KEY,
     document TEXT NOT NULL,
     unit TEXT NOT NULL,
     is_open INTEGER NOT NULL,
     is_owing INTEGER NOT NULL
   ) STRICT;
   CREATE TABLE pull_requests (
     id TEXT PRIMARY KEY,
     document TEXT NOT NULL,
     node TEXT UNIQUE,
     integration TEXT
   ) STRICT;
   CREATE TABLE comments (
     id TEXT PRIMARY KEY,
     document TEXT NOT NULL,
     rest TEXT
   ) STRICT;
   CREATE TABLE cycle (
     id INTEGER PRIMARY KEY CHECK (id = 1),
     started_at TEXT,
     trouble TEXT NOT NULL,
     apart TEXT NOT NULL,
     division TEXT NOT NULL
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
    read(unit) {
      const [found] = changes.where("id = ?", unit);
      return found && ("damaged" in found ? "damaged" : found.aggregate);
    },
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

export function publicationsIn(database: Database, clock: Clock): PublicationRepository {
  const publications = documentRepository<Publication, never>({
    database,
    clock,
    table: "publications",
    columns: (publication) => ({
      unit: publication.unit,
      is_open: Number(isGoingOn(publication)),
      is_owing: Number(owesAnswer(publication)),
    }),
    apply: forget,
  });
  const find = (id: string) => publications.find(id);
  const ofUnit = "unit = ? ORDER BY rowid";
  return {
    find,
    create: (aggregate) =>
      void publications.create(publicationId(aggregate), { aggregate, answer }),
    update: (id, decide) =>
      void publications.update(id, (current) => {
        const aggregate = decide(current);
        // A fall right after this would leave the failures of what is over.
        const over = { kind: "forget", object: objectOf(id) } as const;
        const isOver = !isGoingOn(aggregate) && !owesAnswer(aggregate);
        return { aggregate, answer, records: isOver ? [over] : [] };
      }),
    ofUnit: (unit) => publications.where(ofUnit, unit).map(({ id }) => find(id)!),
    readOfUnit(unit) {
      const found = publications.where(ofUnit, unit);
      const readable = found.flatMap((each) => ("damaged" in each ? [] : [each.aggregate]));
      return readable.length === found.length ? readable : "damaged";
    },
    goingOn: () =>
      publications
        .where("is_open = 1 OR is_owing = 1")
        .filter((found) => !("damaged" in found))
        .map(({ id }) => id),
    damaged: () =>
      publications
        .where("TRUE")
        .filter((found) => "damaged" in found)
        .map(({ id }) => id.split("/")[0]!),
  };
}

const integrationIn = ({ outcome, isTold }: Merge) => {
  if (outcome === null) return "undetermined";
  return isTold ? "told" : "untold";
};

export function pullRequestsIn(database: Database, clock: Clock): OwnPullRequestRepository {
  const pullRequests = documentRepository<OwnPullRequest, never>({
    database,
    clock,
    table: "pull_requests",
    columns: ({ linked }) => ({
      node: linked?.node ?? null,
      integration: linked?.merge ? integrationIn(linked.merge) : null,
    }),
    apply: forget,
  });
  return {
    find: (unit) => pullRequests.find(unit),
    read(unit) {
      const [found] = pullRequests.where("id = ?", unit);
      return found && ("damaged" in found ? "damaged" : found.aggregate);
    },
    save(unit, aggregate) {
      // A fall right after this would leave the failures of what is over.
      const over = { kind: "forget", object: mergeOf(unit) } as const;
      const records = aggregate.linked?.merge?.isTold ? [over] : [];
      const decision = { aggregate, answer, records };
      if (pullRequests.find(unit)) pullRequests.update(unit, () => decision);
      else pullRequests.create(unit, decision);
    },
    // Over the columns: the units that ended only grow in number, and nobody needs their documents.
    followed: () =>
      database.read.all(
        `SELECT pull_requests.id AS unit, node, repository
           FROM pull_requests JOIN changes ON changes.id = pull_requests.id
          WHERE node IS NOT NULL AND json_valid(pull_requests.document)
            AND (integration = 'undetermined' OR (integration IS NULL AND ended_at IS NULL))
          ORDER BY repository, unit`,
      ) as Followed[],
    unsettled: () =>
      database.read
        .all(
          "SELECT id FROM pull_requests WHERE integration IN ('undetermined', 'untold') AND json_valid(document)",
        )
        .map(({ id }) => String(id)),
    damaged: () =>
      pullRequests
        .where("TRUE")
        .filter((found) => "damaged" in found)
        .map(({ id }) => id),
  };
}

export function commentsIn(database: Database, clock: Clock): CommentRepository {
  const comments = documentRepository<Comment, never>({
    database,
    clock,
    table: "comments",
    columns: ({ rest }) => ({ rest }),
    apply: forget,
  });
  return {
    find: (unit) => comments.find(unit),
    read(unit) {
      const [found] = comments.where("id = ?", unit);
      return found && ("damaged" in found ? "damaged" : found.aggregate);
    },
    save(unit, aggregate) {
      // A fall right after this would leave the failures of what is over.
      const over = { kind: "forget", object: commentOf(unit) } as const;
      const decision = { aggregate, answer, records: aggregate.rest ? [over] : [] };
      if (comments.find(unit)) comments.update(unit, () => decision);
      else comments.create(unit, decision);
    },
    unsettled: () =>
      database.read
        .all(
          `SELECT pull_requests.id FROM pull_requests
             JOIN changes ON changes.id = pull_requests.id
             LEFT JOIN comments ON comments.id = pull_requests.id
            WHERE node IS NOT NULL AND json_valid(pull_requests.document)
              AND json_valid(changes.document) AND json_valid(ifnull(comments.document, '{}'))
              AND (ended_at IS NULL OR (comments.id IS NOT NULL AND
                (rest IS NULL OR (rest = 'without-outcome' AND integration IN ('untold', 'told')))))`,
        )
        .map(({ id }) => String(id)),
    damaged: () =>
      comments
        .where("TRUE")
        .filter((found) => "damaged" in found)
        .map(({ id }) => id),
  };
}

export function cycleIn(database: Database): CycleRecords {
  return {
    find() {
      const row = database.read.one("SELECT * FROM cycle");
      if (row === undefined) return noCycle;
      const [trouble, apart, division] = [row["trouble"], row["apart"], row["division"]].map(
        (each) => JSON.parse(String(each)),
      );
      return { startedAt: row["started_at"], trouble, apart, division } as Cycle;
    },
    save({ startedAt, trouble, apart, division }) {
      database.transaction((db) =>
        db.run(
          "INSERT OR REPLACE INTO cycle VALUES (1, ?, ?, ?, ?)",
          startedAt,
          JSON.stringify(trouble),
          JSON.stringify(apart),
          JSON.stringify(division),
        ),
      );
    },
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
