import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { systemClock } from "@factory/shared/clock";
import { openDatabase } from "@factory/shared/sqlite";
import { expect, test } from "vitest";
import { steps } from "../../src/adapters/records.ts";
import {
  createRecords,
  createResources,
  migrateRecords,
  recordsVersion,
} from "../../src/module.ts";
import { temporaryFolder } from "../folder.ts";
import { neighborsOf } from "../neighbors.ts";

const need = { id: "s1", owner: { type: "work", unit: "W1" } } as const;

test("the records in a file open again, with what was granted", async (t) => {
  const root = await temporaryFolder(t);
  const directory = join(root, "resources");
  createRecords(directory);
  expect((await stat(directory)).mode & 0o777).toBe(0o700);
  migrateRecords(directory);
  expect(recordsVersion(directory)).toEqual({ found: 1, expected: 1 });
  const open = async () => {
    const module = await createResources({
      directory,
      credentials: root,
      sandboxPrograms: root,
      clock: systemClock,
      log: () => {},
      ...neighborsOf(),
    });
    await module.recover();
    module.start();
    return module;
  };

  const before = await open();
  expect(await before.slots.request(need)).toEqual({ kind: "granted" });
  await before.stop();
  before.close();
  await expect(before.slots.read(need)).rejects.toThrow("database is not open");
  // What was on the way when it fell.
  const transfers = join(directory, "transfers");
  expect((await stat(transfers)).mode & 0o777).toBe(0o700);
  await writeFile(join(transfers, "one"), "half");
  await mkdir(join(transfers, "folder"));

  const after = await open();
  t.onTestFinished(() => after.close());
  expect(await readdir(transfers)).toEqual([]);
  expect(await after.slots.read(need)).toEqual({ kind: "granted" });
});

test("each Installation is born with its own mark", async (t) => {
  const folder = await temporaryFolder(t);
  const marks = ["one", "other"].map((name) => {
    const directory = join(folder, name);
    createRecords(directory);
    using database = new DisposableStack();
    const opened = database.adopt(openDatabase(join(directory, "records.db"), steps), (db) =>
      db.close(),
    );
    return opened.read.one("SELECT mark FROM installation")?.["mark"];
  });
  for (const mark of marks) expect(mark).toMatch(/^[0-9a-f]{12}$/);
  expect(new Set(marks).size).toBe(2);
});
