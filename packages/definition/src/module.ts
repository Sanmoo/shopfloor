import { mkdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { ReservedReferences } from "@factory/administration/api/reserved-references";
import type { TrustSource } from "@factory/administration/api/trust-source";
import { textOf, type Clock } from "@factory/shared/clock";
import { runGit } from "@factory/shared/command";
import type { GitHub } from "@factory/shared/github";
import type { Log } from "@factory/shared/log";
import { createMutex } from "@factory/shared/mutex";
import {
  createDatabase,
  databaseVersion,
  migrateDatabase,
  openDatabase,
  type Database,
  type Step,
} from "@factory/shared/sqlite";
import { openContents, sha256 } from "./adapters/contents.ts";
import { readDefinition } from "./adapters/definition.ts";
import { recordsIn, steps } from "./adapters/records.ts";
import { createSource } from "./adapters/source.ts";
import type { CandidateValidation } from "./api/candidate-validation.ts";
import type { DefinitionApplication } from "./api/definition-application.ts";
import type { DefinitionBinding } from "./api/definition-binding.ts";
import type { DefinitionContent } from "./api/definition-content.ts";
import type { LiveBindings } from "./api/live-bindings.ts";
import type { ModelQueue } from "./api/model-queue.ts";
import { createAppliedVersion } from "./application/applied-version.ts";
import { createCandidates } from "./application/candidate.ts";
import { createDefinitionApplication } from "./application/definition-application.ts";
import { createKeptVersions } from "./application/kept-versions.ts";
import type { Contents, DefinitionSource } from "./application/ports.ts";

const databaseIn = (directory: string) => join(directory, "records.db");

export function createRecords(directory: string): void {
  mkdirSync(directory, { mode: 0o700 });
  createDatabase(databaseIn(directory), steps);
}

export function migrateRecords(directory: string): void {
  migrateDatabase(databaseIn(directory), steps);
}

export function recordsVersion(directory: string): { found: number; expected: number } {
  return { found: databaseVersion(databaseIn(directory)), expected: steps.length };
}

export type Lifecycle = {
  recover(): Promise<void>;
  start(): void;
  stop(): Promise<void>;
  close(): void;
};

export type Deps = {
  /** `records/definition`. */
  directory: string;
  clock: Clock;
  log: Log;
  /** `of('definition')`. */
  github: GitHub;
  operatingCondition: OperatingCondition;
  trustSource: TrustSource;
  reservedReferences: ReservedReferences;
  /** By the name of the module. The ones that are also in `liveBindings` are asked last. */
  candidateValidation: Readonly<Record<string, CandidateValidation>>;
  liveBindings: Readonly<Record<string, LiveBindings>>;
};

export type Adapters = {
  readonly openDatabase: (path: string, steps: readonly Step[]) => Database;
  readonly source: DefinitionSource;
  readonly contents: Contents;
};

export type DefinitionModule = {
  definitionApplication: DefinitionApplication;
  definitionBinding: DefinitionBinding;
  definitionContent: DefinitionContent;
  modelQueue: ModelQueue;
  /** Of the module itself, and not a contract: how its tests apply a version. */
  internal: Pick<ReturnType<typeof createAppliedVersion>, "promote">;
};

export async function createDefinition(
  deps: Deps,
  adapters: Partial<Adapters> = {},
): Promise<DefinitionModule & Lifecycle> {
  const { directory, clock, log, github } = deps;
  const incoming = join(directory, "incoming");
  const {
    openDatabase: open = openDatabase,
    source = createSource({ github, clock, incoming, runGit }),
  } = adapters;

  using opening = new DisposableStack();
  const database = opening.adopt(open(databaseIn(directory), steps), (opened) => opened.close());
  const contents = adapters.contents ?? (await openContents(join(directory, "contents")));
  const { versions, installation } = recordsIn(database);
  const keptVersions = createKeptVersions({
    versions,
    contents,
    source,
    readDefinition,
    sha256,
    reportDamage: (damage) => log({ code: "content-damaged", ...damage }),
  });
  const { load, copyFolder } = keptVersions;
  const now = () => textOf(clock.now());
  const { applied, modelQueue, definitionBinding, promote } = createAppliedVersion({
    installation,
    load,
    sha256,
    // The position of the module, which is the order in which who needs more than one takes them.
    whileUnchanged: createMutex(2),
    now,
  });
  const candidates = createCandidates({
    ...deps,
    versions,
    keptVersions,
    installation,
    source,
    readDefinition,
    sha256,
    now,
  });
  opening.move();

  return {
    definitionApplication: createDefinitionApplication({
      ...deps,
      candidates,
      keptVersions,
      installation,
      now,
      elapsed: () => clock.elapsed(),
    }),
    definitionBinding,
    definitionContent: {
      applied,
      async read({ version }) {
        const loaded = await load(version);
        return loaded ? { kind: "read", definition: loaded.definition } : { kind: "unreadable" };
      },
      copyFolder,
    },
    modelQueue,
    internal: { promote },
    async recover() {
      await rm(incoming, { recursive: true, force: true });
      await keptVersions.recover();
    },
    start() {
      // Every act ends in its own call: nothing stays pending for a loop.
    },
    async stop() {
      // The same.
    },
    close: () => database.close(),
  };
}
