import { readdir, stat } from "node:fs/promises";
import { expect, test } from "vitest";
import { createRecords, createSteering, migrateRecords, recordsVersion } from "../../src/module.ts";
import { at, idOf, label } from "../application/installation.ts";
import { temporaryFolder } from "../folder.ts";
import { surroundings } from "./steering.ts";

test("the records in a file open again, and go on from where they were", async (t) => {
  const folder = await temporaryFolder(t);
  const { deps, world, clock, provider, logged } = await surroundings(folder, { "acme/a": label });
  const { directory } = deps;
  createRecords(directory);
  expect((await stat(directory)).mode & 0o777).toBe(0o700);
  migrateRecords(directory);
  expect(recordsVersion(directory)).toEqual({ found: 1, expected: 1 });
  const id = idOf(world.open(world.create("acme/a", 1), 41, label));
  const asked = () => provider.calls.filter(({ module }) => module !== null);

  // The first cycle finds the ticket, and then reads it. The one after the restart already knows it.
  for (const [seconds, calls] of [
    [0, 2],
    [60, 3],
  ] as const) {
    const cycle = Promise.withResolvers<void>();
    const github = { ...deps.github, cycleEnded: () => cycle.resolve() };
    const module = await createSteering({ ...deps, github });
    await module.recover();
    module.start();
    await clock.advance(0);
    await clock.advance(seconds * 1000);
    await cycle.promise;
    expect(asked()).toHaveLength(calls);
    expect(() => module.authorization(id)).toThrow(`no open unit can be read in the ticket ${id}`);
    await module.stop();
    module.close();
    // SQLite leaves other files while somebody has it open.
    expect(await readdir(directory)).toEqual(["contents", "records.db"]);
  }
  expect(
    asked().map(({ at: instant, request }) => [instant, request.includes("nodes(ids")]),
  ).toEqual([
    [at("10:00:00"), false],
    [at("10:00:00"), true],
    [at("10:01:00"), true],
  ]);
  expect(provider.problems).toEqual([]);
  expect(logged).toEqual([]);
});
