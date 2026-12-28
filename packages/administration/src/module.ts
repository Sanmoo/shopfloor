import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { textOf, type Clock } from "@factory/shared/clock";
import { createMutex } from "@factory/shared/mutex";
import {
  createDatabase,
  databaseVersion,
  migrateDatabase,
  openDatabase,
  type Database,
  type Step,
} from "@factory/shared/sqlite";
import { checkConfiguration } from "./adapters/configuration.ts";
import { installationFolder } from "./adapters/installation-folder.ts";
import { installationLock } from "./adapters/installation-lock.ts";
import { recordsIn, steps } from "./adapters/records.ts";
import type { ConfigurationApplication } from "./api/configuration-application.ts";
import type { ConfigurationHold } from "./api/configuration-hold.ts";
import type { ConfigurationValidation } from "./api/configuration-validation.ts";
import type { ConfigurationView } from "./api/configuration-view.ts";
import type { Epoch } from "./api/epoch.ts";
import type { InstallationPreparation } from "./api/installation-preparation.ts";
import type { Problem } from "./api/types.ts";
import { createConfigurationApplication } from "./application/configuration-application.ts";
import { createConfigurationView } from "./application/configuration-view.ts";
import { takeLock, type LockAnswer } from "./application/lock.ts";
import type { InstallationAdapters, InstallationFolder } from "./application/ports.ts";
import { createPreparation, type Socket } from "./application/preparation.ts";
import { newState, situationOf, stateFile, type Situation } from "./domain/situation.ts";

export type { Situation };

export type Installation = {
  preparation: InstallationPreparation;
  /** Where the socket of the CLI goes. */
  socket(): Socket;
  /** One process at a time acts for the Installation. A live Controller: `busy` at once. A CLI: waits for it, up to 30 s for the
   *  Controller and 5 s for another CLI. `release` gives it back, and so does the end of the process. */
  lock(holder: "controller" | "cli"): Promise<LockAnswer>;
  /** Whose records are these. Opens no database. Only with the lock. */
  situation(): Promise<Situation>;
  /** The own validation of `config.yaml`, without validators and without records. */
  declared(): Promise<
    | { readonly kind: "valid" }
    | { readonly kind: "refused"; readonly problems: readonly Problem[] }
    | { readonly kind: "unreadable"; readonly reason: string }
  >;
  /** Writes the `state.json` of new records, in the folder that the assembly is building. */
  writeState(directory: string): Promise<void>;
};

/** The longest path that Linux accepts for a socket. */
const maxSocketBytes = 107;

export function openInstallation(
  deps: { readonly root: string; readonly release: string; readonly clock: Clock },
  adapters: Partial<InstallationAdapters> = {},
): Installation {
  const { root, release, clock } = deps;
  const { folder = installationFolder, lock = installationLock(root) } = adapters;
  const path = join(root, "run", "controller.sock");
  const socketBytes = Buffer.byteLength(path);
  const socket: Socket =
    socketBytes <= maxSocketBytes ? { kind: "fits", path } : { kind: "root-too-long", socketBytes };
  return {
    preparation: createPreparation(root, socket, folder),
    socket: () => socket,
    lock: (holder) => takeLock(holder, lock, clock),
    async situation() {
      const hasRecords = await folder.has(join(root, "records"));
      return situationOf(hasRecords ? await folder.read(join(root, stateFile)) : null, release);
    },
    async declared() {
      const found = await folder.read(join(root, "config.yaml"));
      if (found.kind === "unreadable") return found;
      const { problems } = checkConfiguration(found.content);
      return problems.length === 0 ? { kind: "valid" } : { kind: "refused", problems };
    },
    writeState: (directory) =>
      folder.write(join(directory, "state.json"), newState(release, textOf(clock.now()))),
  };
}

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
  /** `records/administration`. */
  directory: string;
  root: string;
  clock: Clock;
  /** By the name of the participant. */
  configurationValidation: Readonly<Record<string, ConfigurationValidation>>;
};

export type Adapters = {
  readonly folder: InstallationFolder;
  readonly openDatabase: (path: string, steps: readonly Step[]) => Database;
};

export type Administration = {
  configurationApplication: ConfigurationApplication;
  configurationHold: ConfigurationHold;
  configurationView: ConfigurationView;
  epoch: Epoch;
};

export async function createAdministration(
  deps: Deps,
  adapters: Partial<Adapters> = {},
): Promise<Administration & Lifecycle> {
  const { directory, root, clock, configurationValidation } = deps;
  const { folder = installationFolder, openDatabase: open = openDatabase } = adapters;
  const database = open(databaseIn(directory), steps);
  const { configurations, records, epoch } = recordsIn(database);
  // The position of the module, which is the order in which who needs more than one takes them.
  const whileUnchanged = createMutex(1);
  const declared = {
    file: join(root, "config.yaml"),
    folder,
    check: checkConfiguration,
    configurations,
  };

  return {
    configurationApplication: createConfigurationApplication({
      ...declared,
      validators: Object.values(configurationValidation),
      records,
      epoch,
      whileUnchanged,
      now: () => textOf(clock.now()),
    }),
    configurationHold: {
      whileUnchanged: async (work) => ({ kind: "done", result: await whileUnchanged(work) }),
    },
    configurationView: createConfigurationView(declared),
    epoch,
    async recover() {
      // Nothing is left behind by a fall.
    },
    start() {
      // There is nothing to do without being asked.
    },
    async stop() {
      // Nothing goes on by itself.
    },
    close: () => database.close(),
  };
}
