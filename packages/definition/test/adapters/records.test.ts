import { memoryDatabase } from "@factory/shared/sqlite";
import { expect, test, vi } from "vitest";
import { recordsIn, steps } from "../../src/adapters/records.ts";
import type { DefinitionVersion } from "../../src/api/types.ts";
import { applicationAfter, readingAfter } from "../../src/domain/installation.ts";

test("a version enters with its files, and an application with its line in the history", (t) => {
  const memory = memoryDatabase(steps);
  const database = memory.open();
  t.onTestFinished(() => {
    database.close();
    memory.discard();
  });
  const transaction = vi.spyOn(database, "transaction");
  const { versions, installation } = recordsIn(database);
  const repository = "acme/factory-definition";
  const kept = ["1", "2"].map((commit) => ({
    version: `${repository}@${commit}` as DefinitionVersion,
    repository,
    commit,
    files: [
      { path: "factory.yaml", digest: "shared", isExecutable: false },
      { path: "skills/tdd/run.sh", digest: `of ${commit}`, isExecutable: true },
    ],
  }));
  for (const version of kept) versions.create(version);

  expect(transaction).toHaveBeenCalledTimes(2);
  expect(versions.find(kept[0]!.version)).toEqual(kept[0]);
  expect(versions.digests()).toEqual(new Set(["shared", "of 1", "of 2"]));
  expect(installation.find()).toEqual({ applied: null, applications: 0, source: null });

  const at = "2026-12-26T10:00:00.000Z";
  const reading = { source: repository, triedAt: at, commit: "2", problem: null };
  installation.observe((current) => readingAfter(current, reading));
  for (const { version } of kept) {
    const act = { version, configurationRevision: 7, author: "ops", at };
    const receipt = { id: version, at, author: "ops", act: "apply", input: {} };
    const apply = () =>
      installation.update(
        (current) => ({ application: applicationAfter(current, act), answer: { kind: "applied" } }),
        receipt,
      );
    expect(apply()).toEqual({ kind: "applied" });
    // The same command has no second effect.
    expect(apply()).toEqual({ kind: "applied" });
  }
  expect(transaction).toHaveBeenCalledTimes(7);
  expect(installation.find()).toEqual({
    applied: { version: kept[1]!.version, commit: "2" },
    applications: 2,
    source: { ...reading, lastReadAt: at },
  });
  const line = { configuration_revision: 7, author: "ops", at };
  expect(database.read.all("SELECT * FROM applications")).toEqual([
    { ...line, number: 1, version: kept[0]!.version, previous: null },
    { ...line, number: 2, version: kept[1]!.version, previous: kept[0]!.version },
  ]);
});
