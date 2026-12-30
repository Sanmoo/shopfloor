import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Database, openDatabase } from "@factory/shared/sqlite";
import { expect, test } from "vitest";
import { steps } from "../../src/adapters/records.ts";
import { createRecords, createSteering, migrateRecords, recordsVersion } from "../../src/module.ts";

test("the records in a file open again, with what was there", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "steering-"));
  t.onTestFinished(() => rm(folder, { recursive: true }));
  const directory = join(folder, "steering");
  createRecords(directory);
  expect((await stat(directory)).mode & 0o777).toBe(0o700);
  migrateRecords(directory);
  expect(recordsVersion(directory)).toEqual({ found: 1, expected: 1 });

  const outside = <T>(work: (database: Database) => T): T => {
    using closing = new DisposableStack();
    const path = join(directory, "records.db");
    return work(closing.adopt(openDatabase(path, steps), (database) => database.close()));
  };
  const ticket = {
    id: "github:777:41",
    document: "{}",
    source: "app",
    reference: "acme/app#41",
    open_unit: null,
    definition: null,
    is_observed: 0,
    observation: 1,
  };
  const names = Object.keys(ticket);
  const insert = `INSERT INTO tickets (${names.join()}) VALUES (${names.map(() => "?").join()})`;
  outside((database) => database.transaction((db) => db.run(insert, ...Object.values(ticket))));

  for (const _ of ["first", "again"]) {
    const module = await createSteering({ directory, off: [] });
    await module.recover();
    module.start();
    expect(await module.installationChanges.changed()).toEqual({ kind: "noted" });
    await module.stop();
    module.close();
    // SQLite leaves other files while somebody has it open.
    expect(await readdir(directory)).toEqual(["records.db"]);
  }
  expect(outside(({ read }) => read.all("SELECT * FROM tickets"))).toEqual([ticket]);
});
