import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { assert, expect, test } from "vitest";
import {
  createAdministration,
  createRecords,
  migrateRecords,
  openInstallation,
  recordsVersion,
} from "../../src/module.ts";
import { example } from "../domain/example.ts";
import { administrationFor } from "./administration.ts";

test("from an empty root to the first revision", async (t) => {
  const { root, file, clock, memory, module, write, apply } = await administrationFor(t);
  await openInstallation({ root, release: "0.1.0", clock }).preparation.prepare();
  const empty = await apply("ops");
  assert(empty.kind === "refused");
  expect(empty.problems.map(({ code }) => code)).toEqual(Array(6).fill("missing-field"));

  // The key itself, in the place of the name of its file.
  const line = "MIIEpAIBAAKCAQEA";
  const key = `|\n    -----BEGIN RSA ${"PRIVATE KEY"}-----\n    ${line}\n    -----END-----`;
  await write(example.replace("github-app.pem", key));
  const pasted = await apply("ops");
  expect(pasted).toMatchObject({
    problems: [{ code: "invalid-value", path: "githubApp.privateKey" }],
  });
  const database = memory.open();
  t.onTestFinished(() => database.close());
  const tables = database.read.all("SELECT name FROM sqlite_schema WHERE type = 'table'");
  const rows = tables.flatMap(({ name }) => database.read.all(`SELECT * FROM ${String(name)}`));
  // The receipts of the two refusals are there.
  expect(JSON.stringify(rows)).toContain("invalid-value");
  const viewed = await module().configurationView.view();
  expect(JSON.stringify([pasted, rows, viewed])).not.toContain(line);

  await write(example);
  expect(await apply("ops")).toMatchObject({ kind: "applied", revision: 1 });
  expect((await module().configurationView.view()).declared).toEqual({ state: "applied" });
  expect(await readFile(file, "utf8")).toBe(example);

  const { trustSource, reservedReferences, sandboxProviders } = module();
  const { harnessSettings, pollingCadence, timeZone } = module();
  expect(await trustSource.current()).toEqual({
    kind: "configured",
    revision: 1,
    source: "acme/factory-definition",
    branch: "main",
    apply: "explicit",
  });
  expect(await reservedReferences.current()).toMatchObject({
    references: ["github-app.pem", "lizard-key"],
  });
  expect(await sandboxProviders.current()).toMatchObject({
    providers: [{ name: "main", key: "lizard-key", region: "us-east-1", size: "small" }],
  });
  expect(await harnessSettings.current()).toMatchObject({
    piRetries: 5,
    simultaneousDelegations: 4,
  });
  expect(await pollingCadence.current()).toMatchObject({ seconds: 60 });
  expect(await timeZone.current()).toMatchObject({ timeZone: "UTC" });
  expect(await module().account()).toMatchObject({
    appId: 123456,
    privateKeyPath: join(root, "credentials", "github-app.pem"),
  });
});

test("a file that is not YAML, before the first revision, is not the Configuration in force", async (t) => {
  const { module, write, apply } = await administrationFor(t);
  await write("version: [");

  expect(await apply("ops")).toMatchObject({ kind: "refused", changes: [] });
  expect((await module().configurationView.view()).declared).toEqual({
    state: "not-applied",
    changes: [],
  });
});

test("what was left of a stop holds until the Controller recovers", async (t) => {
  const { module, create } = await administrationFor(t);
  module().stopRequested();
  const next = await create("controller");
  t.onTestFinished(() => next.close());
  expect(await next.operatingCondition.check({ act: "start" })).toEqual({ kind: "withheld" });

  await next.recover();
  expect(await next.operatingCondition.check({ act: "start" })).toEqual({ kind: "allowed" });
});

test("the records in a file open again, with what was applied", async (t) => {
  const { root, clock, write } = await administrationFor(t);
  const directory = join(root, "administration");
  createRecords(directory);
  expect((await stat(directory)).mode & 0o777).toBe(0o700);
  migrateRecords(directory);
  expect(recordsVersion(directory)).toEqual({ found: 1, expected: 1 });

  const open = () =>
    createAdministration({
      directory,
      root,
      credentials: join(root, "credentials"),
      mode: "controller",
      clock,
      configurationValidation: {},
    });
  await write(example);
  const first = await open();
  await first.recover();
  first.start();
  await first.configurationApplication.apply({ command: { id: "1-1", author: "ops" } });
  await first.stop();
  first.close();
  await expect(first.epoch.current()).rejects.toThrow("database is not open");

  const second = await open();
  expect((await second.configurationView.view()).revision).toMatchObject({ number: 1 });
  second.close();
});
