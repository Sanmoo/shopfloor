import { stat } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import {
  createAdministration,
  createRecords,
  migrateRecords,
  recordsVersion,
} from "../../src/module.ts";
import { example } from "../domain/example.ts";
import { administrationFor } from "./administration.ts";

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
