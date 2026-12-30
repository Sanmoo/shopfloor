import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { controlledClock } from "@factory/shared/controlled-clock";
import { expect, test } from "vitest";
import { openInstallation } from "../../src/module.ts";
import { temporaryFolder } from "./folder.ts";

const open = (root: string, release = "0.1.0") =>
  openInstallation({ root, release, clock: controlledClock("2026-12-24T10:00:00.000Z") });

test("the path of the socket fits in 107 bytes, and not in 108", () => {
  const root = `/${"x".repeat(107 - "//run/controller.sock".length)}`;

  expect(open(root).socket()).toEqual({ kind: "fits", path: `${root}/run/controller.sock` });
  expect(open(`${root}x`).socket()).toEqual({ kind: "root-too-long", socketBytes: 108 });
});

test("new records are of the Release that wrote their state", async (t) => {
  const root = await temporaryFolder(t);
  expect(await open(root).situation()).toEqual({ kind: "no-records" });

  await mkdir(join(root, "records.new"));
  await open(root).writeState(join(root, "records.new"));
  await rename(join(root, "records.new"), join(root, "records"));

  const state = join(root, "records", "state.json");
  expect(JSON.parse(await readFile(state, "utf8"))).toEqual({
    format: 1,
    release: "0.1.0",
    createdAt: "2026-12-24T10:00:00.000Z",
    closedAt: null,
  });
  expect((await stat(state)).mode & 0o777).toBe(0o600);
  expect(await open(root).situation()).toEqual({ kind: "own" });
  expect(await open(root, "0.2.0").situation()).toEqual({ kind: "other-open", release: "0.1.0" });
});

test("`records/` whose `state.json` cannot be read is never `no-records`", async (t) => {
  const root = await temporaryFolder(t);
  await mkdir(join(root, "records"));
  expect(await open(root).situation()).toEqual({
    kind: "unreadable",
    file: "records/state.json",
    reason: "o arquivo não existe",
  });

  await writeFile(join(root, "records", "state.json"), "{}", { mode: 0o000 });
  expect(await open(root).situation()).toEqual({
    kind: "unreadable",
    file: "records/state.json",
    reason: expect.stringContaining("EACCES") as string,
  });
});
