import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { controlledClock } from "@factory/shared/controlled-clock";
import { assert, expect, test } from "vitest";
import { openInstallation } from "../../src/module.ts";
import { example } from "../domain/example.ts";
import { temporaryFolder } from "./folder.ts";

const open = (root: string) =>
  openInstallation({ root, release: "0.1.0", clock: controlledClock("2026-12-24T10:00:00.000Z") });

test("the file that `prepare` creates is refused until the team fills it in", async (t) => {
  const root = await temporaryFolder(t);
  await open(root).preparation.prepare();

  const answer = await open(root).declared();
  assert(answer.kind === "refused");
  expect(answer.problems.map(({ code, path }) => [code, path])).toEqual([
    ["missing-field", "definition.branch"],
    ["missing-field", "definition.repository"],
    ["missing-field", "githubApp.id"],
    ["missing-field", "githubApp.privateKey"],
    ["missing-field", "sandboxProviders[0].key"],
    ["missing-field", "sandboxProviders[0].project"],
  ]);

  await writeFile(join(root, "config.yaml"), example);
  expect(await open(root).declared()).toEqual({ kind: "valid" });
});

test("a file with 64 KiB is read", async (t) => {
  const root = await temporaryFolder(t);
  await writeFile(join(root, "config.yaml"), `${example}#`.padEnd(64 * 1024, "x"));

  expect(await open(root).declared()).toEqual({ kind: "valid" });
});

test("a file that nobody created", async (t) => {
  const root = await temporaryFolder(t);
  const missing = { kind: "missing", reason: "o arquivo não existe" };
  expect(await open(root).declared()).toEqual(missing);
});

test.for<[reason: string, create: (path: string) => Promise<unknown>]>([
  [
    "ele é um link",
    async (path) => {
      await writeFile(`${path}.old`, example);
      await symlink(`${path}.old`, path);
    },
  ],
  ["ele não é um arquivo comum", (path) => mkdir(path)],
  ["ele tem mais de 64 KiB", (path) => writeFile(path, `${example}#`.padEnd(64 * 1024 + 1, "x"))],
  ["Error: EACCES: permission denied", (path) => writeFile(path, example, { mode: 0o000 })],
])("a file that cannot be read: %s", async ([reason, create], t) => {
  const root = await temporaryFolder(t);
  await create(join(root, "config.yaml"));

  expect(await open(root).declared()).toEqual({
    kind: "unreadable",
    reason: expect.stringMatching(new RegExp(`^${reason}`)) as string,
  });
});
