import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { controlledClock } from "@factory/shared/controlled-clock";
import type { GitHub } from "@factory/shared/github";
import { createLog } from "@factory/shared/log";
import { memoryDatabase } from "@factory/shared/sqlite";
import type { TestContext } from "vitest";
import { sha256 } from "../../src/adapters/contents.ts";
import { steps } from "../../src/adapters/records.ts";
import type { DefinitionVersion } from "../../src/api/types.ts";
import { createDefinition, type DefinitionModule, type Lifecycle } from "../../src/module.ts";
import type { ExampleFiles } from "../domain/example.ts";
import { sourceInMemory, type SourceState } from "../doubles/source.ts";
import { temporaryFolder } from "../folder.ts";

const source = "acme/factory-definition";

/** Changes one byte of what is kept in `directory` with this content. */
export async function damageContent(directory: string, content: string | Uint8Array) {
  const file = join(directory, "contents", sha256(content));
  const bytes = await readFile(file);
  bytes[0]! ^= 1;
  await writeFile(file, bytes);
  return file;
}

/** The real module, over a temporary folder and a database in memory. Its source is the double. */
export async function definitionFor(t: TestContext) {
  const directory = join(await temporaryFolder(t), "definition");
  await mkdir(directory);
  const clock = controlledClock("2026-12-26T10:00:00.000Z");
  const memory = memoryDatabase(steps);
  const commits: Record<string, ExampleFiles> = {};
  const state: SourceState = { tips: {}, commits, problem: null, wait: async () => {} };
  const repository = sourceInMemory(state);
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
      // The double of the source takes the place of who would ask it.
      { directory, clock, log, github: {} as GitHub },
      { openDatabase: () => memory.open(), source: repository },
    );
  let module: DefinitionModule & Lifecycle = await create();
  t.onTestFinished(() => {
    module.close();
    memory.discard();
  });
  const searchOf = (version: DefinitionVersion) => ({
    source,
    commit: version.slice(source.length + 1),
    startedAt: clock.elapsed(),
  });

  return {
    directory,
    logged,
    module: () => module,
    /** Over the same records, as a new Controller. */
    restart: async () => {
      module.close();
      module = await create();
      await module.recover();
      return module;
    },
    keep: async (version: DefinitionVersion, files: ExampleFiles) => {
      const search = searchOf(version);
      commits[search.commit] = files;
      return await repository.withCommit(search, async (listed) => {
        const read = await listed.read();
        if (read.kind === "not-read") return read;
        const { files: contents } = read;
        return await module.internal.keep({ ...search, files: listed.files, contents });
      });
    },
    apply: (version: DefinitionVersion) =>
      module.internal.promote({ version, configurationRevision: 1, author: "ops" }),
    damage: (version: DefinitionVersion, path: string) =>
      damageContent(directory, commits[searchOf(version).commit]![path]!.content),
    repair: (version: DefinitionVersion) => module.internal.repair(searchOf(version)),
  };
}
