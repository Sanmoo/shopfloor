import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { assert, expect, test, vi } from "vitest";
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
  const { root, file, clock, memory, logged, module, write, apply } = await administrationFor(t);
  await openInstallation({ root, release: "0.1.0", clock }).preparation.prepare();
  // What the loop does goes to the log too.
  module().start();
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
  expect(JSON.stringify([pasted, rows, viewed, logged])).not.toContain(line);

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

const items = [{ subject: "Sandbox S3", cause: "não terminou", action: "espere" }];

test("the Controller ends only when every module confirms the stop", async (t) => {
  const { clock, changes, stops, exits, logged, module, write, apply, restart } =
    await administrationFor(t);
  clock.set("2026-12-24T21:00:00.000Z");
  (await restart()).start();
  // Both of them already answered a change when the one of the stop comes.
  await write(example);
  await apply("ops");
  await clock.advance(0);
  clock.set("2026-12-24T22:00:00.000Z");
  stops.resources.answer = { kind: "pending", items };
  await module().installationControl.stop({ command: { id: "1-1", author: "ops" } });
  await clock.advance(0);
  expect([changes.execution.told, changes.resources.told]).toEqual([2, 2]);

  await clock.advance(15_000);
  expect((await module().installationView.view()).controller).toMatchObject({
    state: "stopping",
    waiting: [{ participant: "resources", items }],
  });
  expect(exits).toEqual([]);
  stops.resources.answer = { kind: "confirmed" };
  await clock.advance(60_000);
  expect(exits).toEqual([["confirmed", "2026-12-24T22:00:16Z"]]);
  // At 22:00 nobody knew of the stop yet, and then once every 2 s.
  expect(stops.resources.asked).toBe(8);
  expect(await module().operatingCondition.check({ act: "start" })).toEqual({ kind: "withheld" });

  expect((await (await restart("cli")).installationView.view()).controller).toEqual({
    state: "stopped",
    end: "confirmed",
    at: "2026-12-24T22:00:16.000Z",
  });
  await restart();
  expect(await module().operatingCondition.check({ act: "start" })).toEqual({ kind: "allowed" });
  expect(logged).toEqual([]);
});

test("the order to stop does not wait for the notice that was failing", async (t) => {
  const { clock, changes, write, apply, restart } = await administrationFor(t);
  const told: string[] = [];
  vi.spyOn(changes.execution, "changed").mockImplementation(async () => {
    told.push(String(clock.now()));
    throw new Error("broken");
  });
  clock.set("2026-12-24T21:57:00.000Z");
  const module = await restart();
  module.start();
  await write(example);
  await apply("ops");
  await clock.advance(3 * 60_000);
  expect(told).toEqual([
    "2026-12-24T21:57:00Z",
    "2026-12-24T21:57:01Z",
    "2026-12-24T21:57:11Z",
    "2026-12-24T21:58:11Z",
    // The next one would be at 22:00:11.
    "2026-12-24T21:59:11Z",
  ]);

  module.stopRequested();
  await clock.advance(0);
  expect(told.at(-1)).toBe("2026-12-24T22:00:00Z");
});

test("a module that breaks in the stop is asked again in 1 s, in 10 s and then every minute", async (t) => {
  const { clock, stops, exits, module } = await administrationFor(t);
  const asked: number[] = [];
  const breaking = vi.spyOn(stops.resources, "check").mockImplementation(async () => {
    asked.push(clock.elapsed() / 1000);
    throw new Error("broken");
  });
  module().start();
  module().stopRequested();
  await clock.advance(200_000);
  expect(asked).toEqual([2, 3, 13, 73, 133, 193]);
  expect(exits).toEqual([]);

  breaking.mockRestore();
  await clock.advance(60_000);
  expect(exits).toEqual([["confirmed", "2026-12-24T10:04:13Z"]]);
});

test("what the CLI applied is told when the Controller starts", async (t) => {
  const { clock, changes, module, write, apply, restart } = await administrationFor(t);
  await restart("cli");
  await write(example);
  await apply("ops");
  await clock.advance(60_000);
  expect(changes.execution.told).toBe(0);

  (await restart()).start();
  await clock.advance(0);
  expect(changes.execution.told).toBe(1);
  // While it runs, nobody waits for the next look of the loop.
  await write(example.replace("main", "release"));
  await apply("ops");
  await clock.advance(0);
  expect(changes.execution.told).toBe(2);

  await module().stop();
  await write(example);
  await apply("ops");
  await clock.advance(60_000);
  expect(changes.execution.told).toBe(2);
});

test("the records close when nobody has anything pending, and open again", async (t) => {
  const { clock, installation, restart } = await administrationFor(t);
  clock.set("2026-12-26T18:00:00.000Z");
  const { installationControl } = await restart("cli");
  const act = (id: string) => ({ command: { id, author: "ops" } });

  expect(await installationControl.closeRecords(act("1-1"))).toMatchObject({ kind: "closed" });
  expect(await installation.situation()).toEqual({
    kind: "own-closed",
    closedAt: "2026-12-26T18:00:00.000Z",
  });

  expect(await installationControl.reopenRecords(act("1-2"))).toEqual({ kind: "reopened" });
  expect(await installation.situation()).toEqual({ kind: "own" });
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
      release: "0.1.0",
      stateFile: join(root, "records", "state.json"),
      credentials: join(root, "credentials"),
      mode: "controller",
      clock,
      log: () => {},
      configurationValidation: {},
      installationChanges: {},
      safeStop: {},
      recordsClosure: {},
      usage: () => ({ modules: [], credentials: [], windows: [] }),
      readWindows: async () => [],
      exit: () => {},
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
