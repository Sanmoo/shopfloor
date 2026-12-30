import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { controlledClock } from "@factory/shared/controlled-clock";
import type { GitHub } from "@factory/shared/github";
import { createMutex } from "@factory/shared/mutex";
import { memoryDatabase } from "@factory/shared/sqlite";
import { expect, test, vi } from "vitest";
import { sampleDefinition } from "../../api-test/definition-content.ts";
import { steps } from "../../src/adapters/records.ts";
import type { DefinitionVersion } from "../../src/api/types.ts";
import {
  createDefinition,
  createRecords,
  migrateRecords,
  recordsVersion,
} from "../../src/module.ts";
import { changed, example } from "../domain/example.ts";
import { temporaryFolder } from "../folder.ts";
import { neighborsOf } from "../neighbors.ts";
import { damageContent, definitionFor } from "./definition.ts";
import { commitFiles, git } from "./repository.ts";

const first: DefinitionVersion = `acme/factory-definition@${"1".repeat(40)}`;
const second: DefinitionVersion = `acme/factory-definition@${"2".repeat(40)}`;
const prompt = "prompts/build.md";

test("a start removes what a fall left, and nothing else", async (t) => {
  const { directory, restart, keep } = await definitionFor(t);
  await keep(first, example);
  const contents = join(directory, "contents");
  const kept = await readdir(contents);
  await writeFile(join(contents, "0".repeat(64)), "of a version that was not kept");
  await mkdir(join(directory, "incoming", "commit-1", "objects"), { recursive: true });

  const { definitionContent } = await restart();
  expect((await readdir(contents)).toSorted()).toEqual(kept.toSorted());
  expect(await readdir(directory)).not.toContain("incoming");
  expect(await definitionContent.read({ version: first })).toMatchObject({ kind: "read" });
});

test("two versions share what is the same, and a damaged file goes to the log with its place", async (t) => {
  const { directory, logged, restart, keep, damage } = await definitionFor(t);
  await keep(first, example);
  await keep(second, changed(prompt, "Implemente", "Faça"));
  const files = Object.keys(example).length;
  expect(await readdir(join(directory, "contents"))).toHaveLength(files + 1);

  const file = await damage(first, prompt);
  const { definitionContent } = await restart();
  expect(await definitionContent.read({ version: first })).toEqual({ kind: "unreadable" });
  expect(await definitionContent.read({ version: second })).toMatchObject({ kind: "read" });
  expect(logged.map((line) => JSON.parse(line) as unknown)).toEqual([
    {
      at: "2026-12-26T10:00:00.000Z",
      module: "definition",
      code: "content-damaged",
      version: first,
      path: prompt,
      file,
    },
  ]);
});

test("the records in a file open again, and the `git` of the machine repairs what was applied", async (t) => {
  const folder = await temporaryFolder(t);
  const directory = join(folder, "definition");
  createRecords(directory);
  expect((await stat(directory)).mode & 0o777).toBe(0o700);
  migrateRecords(directory);
  expect(recordsVersion(directory)).toEqual({ found: 1, expected: 1 });

  const source = join(folder, "source");
  await mkdir(source);
  await git(source, ["init", "--quiet", "--bare"]);
  const commit = await commitFiles(source, example);
  const version: DefinitionVersion = `${source}@${commit}`;
  const clock = controlledClock("2026-12-26T10:00:00.000Z");
  // The time of the `git` runs from the act, and not from the start of the Controller.
  await clock.advance(61_000);
  const open = async () => {
    const module = await createDefinition({
      directory,
      clock,
      log: () => {},
      // Nothing of GitHub is asked for a local repository.
      github: {} as GitHub,
      ...neighborsOf(source),
    });
    await module.recover();
    module.start();
    return module;
  };

  const before = await open();
  const checked = await before.definitionApplication.check({ commit });
  expect(checked).toMatchObject({ kind: "valid", commit, changes: null });
  const command = { id: "1-aa", author: "ops" };
  const applied = await before.definitionApplication.apply({ command, commit });
  expect(applied).toMatchObject({ kind: "applied", version });
  await before.stop();
  before.close();
  await expect(before.definitionContent.applied()).rejects.toThrow("database is not open");

  await damageContent(directory, example[prompt]!.content);
  const after = await open();
  t.onTestFinished(() => after.close());
  const { definitionContent, definitionApplication } = after;
  expect(await definitionContent.applied()).toEqual({ kind: "nothing-applied" });
  expect(await definitionApplication.check({ commit })).toMatchObject({ repaired: true });
  expect(await definitionContent.applied()).toEqual({ kind: "applied", version });
  expect(await definitionContent.read({ version })).toEqual({
    kind: "read",
    definition: sampleDefinition({ version }),
  });
});

test("a token in the place of a name is not in an answer, in the log nor in the records", async (t) => {
  const { directory, memory, logged, commits, module } = await definitionFor(t);
  const token = "a1".repeat(100);
  const commit = "3".repeat(40);
  commits[commit] = changed("factory.yaml", "credential: claude-login", `credential: ${token}`);
  const { definitionApplication } = module();

  const checked = await definitionApplication.check({ commit });
  const command = { id: "1-aa", author: "ops" };
  const applied = await definitionApplication.apply({ command, commit });
  const place = { code: "invalid-value", file: "factory.yaml", line: 3 };
  for (const answer of [checked, applied]) {
    expect(answer).toMatchObject({ kind: "refused", diagnostics: [place] });
  }

  const database = memory.open();
  t.onTestFinished(() => database.close());
  const tables = database.read.all("SELECT name FROM sqlite_schema WHERE type = 'table'");
  const rows = tables.map(({ name }) => database.read.all(`SELECT * FROM ${String(name)}`));
  expect(JSON.stringify(rows)).toContain("invalid-value");
  expect(await readdir(directory, { recursive: true })).toEqual(["contents"]);
  expect(JSON.stringify([checked, applied, logged, rows])).not.toContain(token);
});

test("the applied version is held after what is below it, and before what is above", async (t) => {
  const { module, keep, apply } = await definitionFor(t);
  await keep(first, example);
  await apply(first);
  const { definitionBinding } = module();
  const [below, above] = [createMutex(1), createMutex(3)];

  const answer = await below(() => definitionBinding.whileApplied(() => above(async () => "all")));
  expect(answer).toEqual({ kind: "done", result: "all" });
});

test("a folder that cannot be opened does not leave the database open", async (t) => {
  const directory = await temporaryFolder(t);
  await writeFile(join(directory, "contents"), "a file");
  const memory = memoryDatabase(steps);
  t.onTestFinished(() => memory.discard());
  const database = memory.open();
  const close = vi.spyOn(database, "close");
  const deps = {
    directory,
    clock: controlledClock("2026-12-26T10:00:00.000Z"),
    log: () => {},
    github: {} as GitHub,
    ...neighborsOf("acme/factory-definition"),
  };

  await expect(createDefinition(deps, { openDatabase: () => database })).rejects.toThrow("EEXIST");
  expect(close).toHaveBeenCalledTimes(1);
});
