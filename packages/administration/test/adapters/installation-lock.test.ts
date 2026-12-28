import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { installationLock } from "../../src/adapters/installation-lock.ts";
import { temporaryFolder } from "../e2e/folder.ts";

afterEach(() => {
  vi.unstubAllEnvs();
});

test("without the program `flock`, it is a defect, and not a busy lock", async (t) => {
  const folder = await temporaryFolder(t);
  vi.stubEnv("PATH", folder);
  expect(() => installationLock(folder).take("cli")).toThrow("flock ENOENT");
});

test("`flock` that ends with another code is a defect, with what it said", async (t) => {
  const folder = await temporaryFolder(t);
  await writeFile(join(folder, "flock"), "#!/bin/sh\necho 'no locks available' >&2\nexit 71\n", {
    mode: 0o700,
  });
  vi.stubEnv("PATH", folder);
  expect(() => installationLock(folder).take("cli")).toThrow("flock ended with 71: no locks");
});

test("a file where nobody wrote yet says nothing", async (t) => {
  const folder = await temporaryFolder(t);
  const lock = installationLock(folder);
  lock.take("cli")?.release();
  await writeFile(join(folder, "run", "controller.lock"), "");
  expect(lock.read()).toBe(null);
});

test("a process that does not exist is not alive", async (t) => {
  const folder = await temporaryFolder(t);
  // Linux never gives a number as large as this one.
  expect(installationLock(folder).isAlive(4_194_305)).toBe(false);
});
