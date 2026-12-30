import { once, received, receiptsTable } from "@factory/shared/receipts";
import type { Connection, Database, Reader, Step } from "@factory/shared/sqlite";
import type { Applied } from "../api/definition-binding.ts";
import type {
  Answer,
  Conflict,
  InstallationRepository,
  Receipt,
  TechnicalRecords,
  VersionRepository,
} from "../application/ports.ts";
import type { Application, Installation, SourceReading } from "../domain/installation.ts";
import type { KeptVersion } from "../domain/version.ts";

/** `installation`: `applied`, and the last time that the source was read. `last_read_at`: the last time that it worked. */
export const steps: readonly Step[] = [
  `${receiptsTable}
   CREATE TABLE versions (
     version TEXT PRIMARY KEY,
     repository TEXT NOT NULL,
     commit_id TEXT NOT NULL
   ) STRICT;
   CREATE TABLE version_files (
     version TEXT NOT NULL REFERENCES versions (version),
     path TEXT NOT NULL,
     digest TEXT NOT NULL,
     is_executable INTEGER NOT NULL CHECK (is_executable IN (0, 1)),
     PRIMARY KEY (version, path)
   ) STRICT;
   CREATE TABLE installation (
     id INTEGER PRIMARY KEY CHECK (id = 1),
     applied TEXT REFERENCES versions (version),
     source TEXT,
     tried_at TEXT,
     read_commit TEXT,
     problem TEXT,
     last_read_at TEXT
   ) STRICT;
   INSERT INTO installation (id) VALUES (1);
   CREATE TABLE applications (
     number INTEGER PRIMARY KEY,
     version TEXT NOT NULL REFERENCES versions (version),
     previous TEXT REFERENCES versions (version),
     configuration_revision INTEGER NOT NULL,
     author TEXT NOT NULL,
     at TEXT NOT NULL
   ) STRICT;`,
];

function installationIn(db: Reader): Installation {
  const applied = db.one(
    `SELECT version, commit_id AS "commit" FROM versions
      WHERE version = (SELECT applied FROM installation)`,
  ) as Applied | undefined;
  const { applications } = db.one("SELECT count(*) AS applications FROM applications") as Pick<
    Installation,
    "applications"
  >;
  const source = db.one(
    `SELECT source, tried_at AS triedAt, read_commit AS "commit", problem, last_read_at AS lastReadAt
       FROM installation
      WHERE source IS NOT NULL`,
  ) as SourceReading | undefined;
  return { applied: applied ?? null, applications, source: source ?? null };
}

export function recordsIn(database: Database): {
  readonly versions: VersionRepository;
  readonly installation: InstallationRepository;
  readonly records: TechnicalRecords;
} {
  const { read } = database;
  /** One transaction: what `work` does, and the receipt. */
  const commit = <A extends Answer>(receipt: Receipt, work: (db: Connection) => A) =>
    database.transaction<Answer>((db) => once(db, receipt, () => work(db))) as A | Conflict;
  return {
    versions: {
      find(version) {
        const found = read.one(
          `SELECT version, repository, commit_id AS "commit" FROM versions WHERE version = ?`,
          version,
        ) as Omit<KeptVersion, "files"> | undefined;
        if (found === undefined) return undefined;
        const files = read.all(
          "SELECT path, digest, is_executable FROM version_files WHERE version = ?",
          version,
        ) as { path: string; digest: string; is_executable: number }[];
        return {
          ...found,
          files: files.map(({ path, digest, is_executable }) => ({
            path,
            digest,
            isExecutable: is_executable === 1,
          })),
        };
      },
      create: ({ version, repository, commit, files }) =>
        database.transaction((db) => {
          db.run("INSERT INTO versions VALUES (?, ?, ?)", version, repository, commit);
          for (const { path, digest, isExecutable } of files) {
            const row = [version, path, digest, Number(isExecutable)];
            db.run("INSERT INTO version_files VALUES (?, ?, ?, ?)", ...row);
          }
        }),
      digests() {
        const files = read.all("SELECT digest FROM version_files");
        return new Set(files.map(({ digest }) => String(digest)));
      },
    },
    installation: {
      find: () => installationIn(read),
      history: (limit) =>
        read.all(
          `SELECT number, version, previous, configuration_revision AS configurationRevision, author, at
             FROM applications
            ORDER BY number DESC
            LIMIT ?`,
          limit,
        ) as Application[],
      update: (decide, receipt) =>
        commit(receipt, (db) => {
          const { application, answer } = decide(installationIn(db));
          const { number, version, previous, configurationRevision, author, at } = application;
          db.run("UPDATE installation SET applied = ?", version);
          db.run(
            "INSERT INTO applications VALUES (?, ?, ?, ?, ?, ?)",
            number,
            version,
            previous,
            configurationRevision,
            author,
            at,
          );
          return answer;
        }),
      observe: (decide) =>
        database.transaction((db) => {
          const { source, triedAt, commit, problem, lastReadAt } = decide(installationIn(db));
          db.run(
            `UPDATE installation SET source = ?, tried_at = ?, read_commit = ?, problem = ?,
                                     last_read_at = ?`,
            source,
            triedAt,
            commit,
            problem,
            lastReadAt,
          );
        }),
    },
    records: {
      received: (receipt) => received(read, receipt),
      keep: (receipt, answer) => commit(receipt, () => answer),
    },
  };
}
