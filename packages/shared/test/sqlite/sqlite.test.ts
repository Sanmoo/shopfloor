import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import type * as sqlite from "node:sqlite";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  createDatabase,
  databaseVersion,
  migrateDatabase,
  openDatabase,
  type Step,
} from "../../src/sqlite/index.ts";

// The real SQLite, where a setting may not hold.
const setting = vi.hoisted(() => ({ change: (sql: string, _db: sqlite.DatabaseSync) => sql }));

vi.mock("node:sqlite", async (importOriginal) => {
  const real = await importOriginal<typeof sqlite>();
  class DatabaseSync extends real.DatabaseSync {
    override exec(sql: string) {
      super.exec(setting.change(sql, this));
    }
    override prepare(sql: string) {
      return super.prepare(setting.change(sql, this));
    }
  }
  return { ...real, DatabaseSync };
});

const first = `
  CREATE TABLE units (id TEXT PRIMARY KEY) STRICT;
  CREATE TABLE stops (unit TEXT NOT NULL REFERENCES units (id)) STRICT;
  INSERT INTO units VALUES ('w1');
`;
const second: Step = (db) => {
  db.run("INSERT INTO units VALUES (?)", "w2");
};

let folder: string;
let path: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "sqlite-"));
  path = join(folder, "records.db");
});
afterEach(async () => {
  setting.change = (sql) => sql;
  await rm(folder, { recursive: true });
});

/** The database of `path`, created with the first step and closed at the end of the test. */
function openFirst() {
  createDatabase(path, [first]);
  const db = openDatabase(path, [first]);
  const units = () => db.read.all("SELECT id FROM units ORDER BY id").map(({ id }) => id);
  return { ...db, units, [Symbol.dispose]: () => db.close() };
}

test("what was written is there after closing and opening again", async () => {
  {
    using db = openFirst();
    const changed = db.transaction((tx) => {
      const count = tx.run("INSERT INTO units VALUES (?), (?)", "w2", "w3");
      // Who reads from outside sees only what is confirmed.
      expect(db.units()).toEqual(["w1"]);
      return count;
    });
    expect(changed).toBe(2);
  }

  // Everything went back to the file, which is only of who created it.
  expect(await readdir(folder)).toEqual(["records.db"]);
  expect((await stat(path)).mode & 0o777).toBe(0o600);
  const db = openDatabase(path, [first]);
  expect(db.read.one("SELECT count(*) AS units FROM units")).toEqual({ units: 3 });
  db.close();
  expect(() => db.read.one("SELECT 1")).toThrow("not open");
});

test("createDatabase refuses a file that exists", async () => {
  await writeFile(path, "");

  expect(() => createDatabase(path, [first])).toThrow("EEXIST");
});

test("openDatabase refuses another version, and changes nothing", async () => {
  createDatabase(path, [first, second]);
  const before = await readFile(path);

  expect(() => openDatabase(path, [first])).toThrow("version 2, and not 1");
  expect(() => openDatabase(path, [first, second, second])).toThrow("version 2, and not 3");
  expect(await readdir(folder)).toEqual(["records.db"]);
  expect(await readFile(path)).toEqual(before);
});

test("nobody creates a file that is missing, and an empty one is refused", async () => {
  expect(() => databaseVersion(path)).toThrow("unable to open");
  expect(() => openDatabase(path, [first])).toThrow("unable to open");
  expect(() => migrateDatabase(path, [first])).toThrow("unable to open");
  await expect(stat(path)).rejects.toThrow("ENOENT");

  await writeFile(path, "");
  expect(() => openDatabase(path, [first])).toThrow("version 0, and not 1");
  expect(() => migrateDatabase(path, [first])).toThrow("cannot migrate from version 0 to 1");
  expect(await readFile(path, "utf8")).toBe("");
});

test("migrateDatabase runs only the steps that are missing", async () => {
  createDatabase(path, [first]);
  migrateDatabase(path, [first, second]);
  migrateDatabase(path, [first, second]);

  // Who creates and who migrates closes what it opened.
  expect(await readdir(folder)).toEqual(["records.db"]);
  expect(databaseVersion(path)).toBe(2);
  using db = new DatabaseSync(path);
  expect(db.prepare("SELECT id FROM units").all()).toEqual([{ id: "w1" }, { id: "w2" }]);
  expect(() => migrateDatabase(path, [first])).toThrow("cannot migrate from version 2 to 1");
});

test("the version is the confirmed one, also when it is only in the file next to the database", () => {
  createDatabase(path, [first]);
  // While someone reads it, nobody brings the changes into the database.
  using other = new DatabaseSync(path);
  other.exec("SELECT * FROM units");
  migrateDatabase(path, [first, second]);

  expect(databaseVersion(path)).toBe(2);
});

test("a function that throws undoes everything", () => {
  using db = openFirst();
  const failure = new Error("refused");

  expect(() =>
    db.transaction((tx) => {
      tx.run("INSERT INTO units VALUES ('w2')");
      throw failure;
    }),
  ).toThrow(failure);
  expect(db.units()).toEqual(["w1"]);
  // The next one is not inside what is left of it.
  db.transaction((tx) => tx.run("INSERT INTO units VALUES ('w3')"));
  expect(db.units()).toEqual(["w1", "w3"]);
});

test("a transaction holds the writing from its beginning", () => {
  using db = openFirst();
  using other = new DatabaseSync(path);

  db.transaction(() => {
    expect(() => other.exec("INSERT INTO units VALUES ('w2')")).toThrow("locked");
  });
});

test("the connection does not work after its transaction, not even inside another one", () => {
  using db = openFirst();
  const old = db.transaction((tx) => tx);

  expect(() => old.one("SELECT 1")).toThrow("transaction is over");
  db.transaction(() => {
    expect(() => old.run("DELETE FROM units")).toThrow("transaction is over");
  });
  expect(db.units()).toEqual(["w1"]);
});

test("after a conflict that ends the transaction, nothing else is written", () => {
  using db = openFirst();

  expect(() =>
    db.transaction((tx) => {
      expect(() => tx.run("INSERT OR ROLLBACK INTO units VALUES ('w1')")).toThrow("UNIQUE");
      tx.run("INSERT INTO units VALUES ('w2')");
    }),
  ).toThrow("transaction is over");
  expect(db.units()).toEqual(["w1"]);
});

const ending = "INSERT OR ROLLBACK INTO units VALUES ('w1')";
test.each<[string, Step[], string]>([
  [
    "the next step",
    [(tx) => expect(() => tx.run(ending)).toThrow("UNIQUE"), "DELETE FROM units"],
    "transaction is over",
  ],
  ["the rest of its text", [`${ending}; DELETE FROM units`], "UNIQUE"],
])("a step that ends the transaction keeps %s from being written", (_, steps, reason) => {
  createDatabase(path, [first]);

  expect(() => migrateDatabase(path, [first, ...steps])).toThrow(reason);
  using db = new DatabaseSync(path);
  expect(db.prepare("SELECT id FROM units").all()).toEqual([{ id: "w1" }]);
});

test("a transaction inside another is refused, and the outer one goes on", () => {
  using db = openFirst();
  db.transaction((tx) => {
    expect(() => db.transaction(() => 1)).toThrow("not authorized");
    tx.run("INSERT INTO units VALUES ('w2')");
  });

  expect(db.units()).toEqual(["w1", "w2"]);
});

test.each([
  ["BEGIN", "not authorized"],
  ["COMMIT", "not authorized"],
  ["ROLLBACK", "not authorized"],
  ["SAVEPOINT a", "not authorized"],
  ["PRAGMA user_version = 9", "not authorized"],
  ["ATTACH ':memory:' AS other", "too many attached databases"],
])("%s is refused in a transaction, in a step and in read", async (sql, reason) => {
  {
    using db = openFirst();
    expect(() => db.transaction((tx) => tx.run(sql))).toThrow(reason);
    expect(() => db.read.one(sql)).toThrow(reason);
  }

  const table = "CREATE TABLE other (id TEXT) STRICT;";
  expect(() => migrateDatabase(path, [first, `${table} ${sql};`])).toThrow(reason);
  expect(() => migrateDatabase(path, [first, (db) => db.run(sql)])).toThrow(reason);
  // Neither the version nor the table of the step.
  openDatabase(path, [first]).close();
  using db = new DatabaseSync(path);
  expect(db.prepare("SELECT name FROM sqlite_schema WHERE name = 'other'").all()).toEqual([]);
});

test("read cannot write", () => {
  using db = openFirst();

  expect(() => db.read.all("INSERT INTO units VALUES ('w2')")).toThrow("readonly");
  expect(db.units()).toEqual(["w1"]);
});

test("a table that is not STRICT is refused", () => {
  createDatabase(path, [first]);

  expect(() => migrateDatabase(path, [first, "CREATE TABLE loose (id TEXT)"])).toThrow(
    "loose is not STRICT",
  );
  expect(databaseVersion(path)).toBe(1);
  expect(() => createDatabase(join(folder, "new.db"), ["CREATE TABLE loose (id TEXT)"])).toThrow(
    "loose is not STRICT",
  );
});

test("the foreign keys are off during the steps, and checked before confirming", () => {
  using db = openFirst();
  const orphan = "INSERT INTO stops VALUES ('w9')";
  expect(() => db.transaction((tx) => tx.run(orphan))).toThrow("FOREIGN KEY");
  db.close();

  expect(() => migrateDatabase(path, [first, orphan])).toThrow("foreign key of stops");
  expect(databaseVersion(path)).toBe(1);
  migrateDatabase(path, [first, `${orphan}; INSERT INTO units VALUES ('w9')`]);
  expect(databaseVersion(path)).toBe(2);
});

test("SIGKILL in the middle of a step leaves the whole database in the old version", async () => {
  createDatabase(path, [first]);
  const mechanism = JSON.stringify(import.meta.resolve("../../src/sqlite/index.ts"));
  // More than the cache holds: part of the step is already on disk when the process dies.
  const child = `
    import { migrateDatabase } from ${mechanism};
    migrateDatabase(${JSON.stringify(path)}, ["", (db) => {
      db.run("CREATE TABLE large (content BLOB) STRICT");
      db.run("DELETE FROM units");
      for (let row = 0; row < 5000; row++) db.run("INSERT INTO large VALUES (randomblob(1000))");
      process.kill(process.pid, "SIGKILL");
    }]);
  `;
  const { signal } = spawnSync(process.execPath, ["--input-type=module", "-e", child]);

  expect(signal).toBe("SIGKILL");
  expect((await stat(`${path}-wal`)).size).toBeGreaterThan(1_000_000);
  expect(databaseVersion(path)).toBe(1);
  using db = new DatabaseSync(path);
  expect(db.prepare("PRAGMA integrity_check").all()).toEqual([{ integrity_check: "ok" }]);
  expect(db.prepare("SELECT id FROM units").all()).toEqual([{ id: "w1" }]);
  expect(db.prepare("SELECT name FROM sqlite_schema WHERE name = 'large'").all()).toEqual([]);
});

test.each([
  ["journal_mode", "journal_mode = wal", "journal_mode = delete"],
  ["synchronous", "synchronous = FULL", "synchronous = NORMAL"],
  ["foreign_keys", "foreign_keys = ON", "foreign_keys = OFF"],
  ["sqlite", "sqlite_version()", "'3.6.0'"],
  ["attach", "", ""],
])("a value of %s that does not hold is refused", async (name, sent, instead) => {
  createDatabase(path, [first]);
  setting.change = (sql, db) => {
    if (name === "attach") db.limits.attach = 1;
    return sql.replace(sent, instead);
  };

  expect(() => openDatabase(path, [first])).toThrow(new RegExp(`does not hold.*"${name}"`));
  expect(await readdir(folder)).toEqual(["records.db"]);
});
