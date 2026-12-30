import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { controlledClock } from "@factory/shared/controlled-clock";
import type { GitHub } from "@factory/shared/github";
import { createLog } from "@factory/shared/log";
import { memoryDatabase } from "@factory/shared/sqlite";
import { assert, type TestContext } from "vitest";
import { sha256 } from "../../src/adapters/contents.ts";
import { steps } from "../../src/adapters/records.ts";
import type { DefinitionVersion } from "../../src/api/types.ts";
import { createDefinition, type DefinitionModule, type Lifecycle } from "../../src/module.ts";
import type { ExampleFiles } from "../domain/example.ts";
import { sourceInMemory, type SourceState } from "../doubles/source.ts";
import { temporaryFolder } from "../folder.ts";
import { neighborsOf } from "../neighbors.ts";
import { commitFiles, git } from "./repository.ts";

const commitOf = (version: DefinitionVersion) => version.slice(-40);

/** Changes one byte of what is kept in `directory` with this content. */
export async function damageContent(directory: string, content: string | Uint8Array) {
  const file = join(directory, "contents", sha256(content));
  const bytes = await readFile(file);
  bytes[0]! ^= 1;
  await writeFile(file, bytes);
  return file;
}

/** The real module, over a temporary folder and a database in memory. Its source is the double, or a local `repository`. */
export async function definitionFor(t: TestContext, repository?: string) {
  const directory = join(await temporaryFolder(t), "definition");
  await mkdir(directory);
  const clock = controlledClock("2026-12-26T10:00:00.000Z");
  const memory = memoryDatabase(steps);
  const commits: Record<string, ExampleFiles> = {};
  const state: SourceState = { tips: {}, commits, problem: null, wait: async () => {} };
  const neighbors = neighborsOf(repository ?? "acme/factory-definition");
  /** The lines of the log. */
  const logged: string[] = [];
  const log = createLog(
    "definition",
    clock,
    () => {},
    (line) => logged.push(line),
  );
  const create = () =>
    createDefinition(
      // Nobody asks it: the source is never there.
      { directory, clock, log, github: {} as GitHub, ...neighbors },
      {
        openDatabase: () => memory.open(),
        ...(repository === undefined ? { source: sourceInMemory(state) } : {}),
      },
    );
  let module: DefinitionModule & Lifecycle = await create();
  t.onTestFinished(() => {
    module.close();
    memory.discard();
  });
  const check = async (version: DefinitionVersion) => {
    const answer = await module.definitionApplication.check({ commit: commitOf(version) });
    assert(answer.kind === "valid", JSON.stringify(answer));
    return answer;
  };

  return {
    directory,
    clock,
    memory,
    state,
    commits,
    neighbors,
    logged,
    module: () => module,
    /** Over the same records, as a new Controller. */
    restart: async () => {
      module.close();
      module = await create();
      await module.recover();
      return module;
    },
    /** Of a kept version, repairs the copy. */
    check,
    keep: async (version: DefinitionVersion, files: ExampleFiles) => {
      commits[commitOf(version)] = files;
      await check(version);
    },
    apply: (version: DefinitionVersion) =>
      module.definitionApplication.apply({
        command: { id: `1-${randomUUID()}`, author: "ops" },
        commit: commitOf(version),
      }),
    damage: (version: DefinitionVersion, path: string) =>
      damageContent(directory, commits[commitOf(version)]![path]!.content),
  };
}

/** The same, with its source in a local repository, which the `git` of the machine reads. */
export async function definitionOverGit(t: TestContext) {
  const repository = join(await temporaryFolder(t), "source");
  await mkdir(repository);
  await git(repository, ["init", "--quiet", "--bare"]);
  const place = await definitionFor(t, repository);
  return {
    ...place,
    repository,
    commit: async (files: ExampleFiles): Promise<DefinitionVersion> =>
      `${repository}@${await commitFiles(repository, files)}`,
  };
}
