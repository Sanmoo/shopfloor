import { mkdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { ConfigurationHold } from "@factory/administration/api/configuration-hold";
import type { ConfigurationValidation } from "@factory/administration/api/configuration-validation";
import type { Epoch } from "@factory/administration/api/epoch";
import type { InstallationChanges } from "@factory/administration/api/installation-changes";
import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { RecordsClosure } from "@factory/administration/api/records-closure";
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
import type { DefinitionStatus } from "./api/definition-status.ts";
import type { LiveBindings } from "./api/live-bindings.ts";
import type { ModelQueue } from "./api/model-queue.ts";
import { createAppliedVersion } from "./application/applied-version.ts";
import { createCandidates } from "./application/candidate.ts";
import { createConfigurationValidation } from "./application/configuration-validation.ts";
import { createDefinitionApplication } from "./application/definition-application.ts";
import { createDefinitionStatus } from "./application/definition-status.ts";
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
  epoch: Epoch;
  operatingCondition: OperatingCondition;
  configurationHold: ConfigurationHold;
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
  definitionStatus: DefinitionStatus;
  modelQueue: ModelQueue;
  configurationValidation: ConfigurationValidation;
  installationChanges: InstallationChanges;
  recordsClosure: RecordsClosure;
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
  const { versions, installation, records } = recordsIn(database);
  const keptVersions = createKeptVersions({
    versions,
    contents,
    source,
    readDefinition,
    sha256,
    reportDamage: (damage) => log({ code: "content-damaged", ...damage }),
  });
  const { load, reload, copyFolder } = keptVersions;
  const now = () => textOf(clock.now());
  // The position of the module, which is the order in which who needs more than one takes them.
  const whileUnchanged = createMutex(2);
  const { applied, modelQueue, definitionBinding } = createAppliedVersion({
    installation,
    load,
    sha256,
    whileUnchanged,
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
      records,
      whileUnchanged,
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
    definitionStatus: createDefinitionStatus({ installation, reload }),
    modelQueue,
    configurationValidation: createConfigurationValidation({ ...deps, installation, load }),
    installationChanges: {
      // Every act reads the Configuration when it needs it.
      changed: async () => ({ kind: "noted" }),
    },
    recordsClosure: {
      check: async () => ({ kind: "nothing-pending", unpublished: [] }),
    },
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
