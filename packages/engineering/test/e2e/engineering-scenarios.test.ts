import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { openDatabase } from "@factory/shared/sqlite";
import { expect, test } from "vitest";
import { steps } from "../../src/adapters/records.ts";
import {
  createEngineering,
  createRecords,
  migrateRecords,
  recordsVersion,
} from "../../src/module.ts";
import { engineeringFor } from "./engineering.ts";

test("the records in a file open again, and each column is what the document says", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "engineering-"));
  t.onTestFinished(() => rm(folder, { recursive: true }));
  const directory = join(folder, "engineering");
  createRecords(directory);
  expect((await stat(directory)).mode & 0o777).toBe(0o700);
  migrateRecords(directory);
  expect(recordsVersion(directory)).toEqual({ found: 1, expected: 1 });

  const { shop } = sampleDefinition().targets;
  const definition = sampleDefinition({ targets: { shop: { ...shop!, repository: "acme/Shop" } } });
  const { deps, definitionContent } = await engineeringFor(t);
  definitionContent.keep(definition);
  const open = async () => {
    const module = await createEngineering({ ...deps, directory });
    await module.recover();
    module.start();
    return module;
  };
  const w1 = {
    unit: "9f3a1c2e-5b7d-4c1e-8a90-1d2e3f4a5b6c",
    definition: definition.version,
    target: "shop",
    ticketSlug: "42",
    footer: "Refs #42",
  };
  const w2 = { ...w1, unit: "0b1c2d3e-0000-4000-8000-000000000000" };

  const before = await open();
  for (const inside of ["repositories", "incoming"])
    expect((await stat(join(directory, inside))).mode & 0o777).toBe(0o700);
  await before.workUnits.register(w1);
  await before.workUnits.register(w2);
  await before.workUnits.end({ unit: w2.unit, endedAt: "2026-12-26T11:00:00.000Z" });
  await before.stop();
  before.close();
  await expect(before.engineeringFailures.list()).rejects.toThrow("database is not open");

  const after = await open();
  t.onTestFinished(() => after.close());
  const registered = { kind: "registered", branch: "factory/42-9f3a1c2e" };
  expect(await after.workUnits.register(w1)).toEqual(registered);

  const database = openDatabase(join(directory, "records.db"), steps);
  t.onTestFinished(() => database.close());
  const documents = database.read.all("SELECT document FROM changes ORDER BY id DESC");
  const { target, ticketSlug, footer } = w1;
  const kept = {
    asked: { definition: definition.version, target, ticketSlug, footer },
    repository: "acme/Shop",
    base: "main",
    branch: "factory/42-9f3a1c2e",
    openPullRequestAs: "draft",
    environment: { from: "target" },
    identity: null,
    startCommit: null,
    versions: [],
    loose: [],
    occurrences: [],
    sandboxes: [],
    left: [],
    looks: [],
    episodes: [],
    debts: [],
    overRuns: [],
    endedAt: null,
  };
  expect(documents.map(({ document }) => JSON.parse(String(document)) as unknown)).toEqual([
    kept,
    { ...kept, branch: "factory/42-0b1c2d3e", endedAt: "2026-12-26T11:00:00.000Z" },
  ]);
  const columns = { repository: "acme/shop", definition: definition.version, is_owing: 0 };
  const columnsOf =
    "SELECT id, repository, branch, definition, ended_at, is_owing FROM changes ORDER BY id DESC";
  expect(database.read.all(columnsOf)).toEqual([
    { ...columns, id: w1.unit, branch: "factory/42-9f3a1c2e", ended_at: null },
    {
      ...columns,
      id: w2.unit,
      branch: "factory/42-0b1c2d3e",
      ended_at: "2026-12-26T11:00:00.000Z",
    },
  ]);
});
