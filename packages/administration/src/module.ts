import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { textOf, type Clock } from "@factory/shared/clock";
import type { Account } from "@factory/shared/github";
import type { Log } from "@factory/shared/log";
import { createMutex } from "@factory/shared/mutex";
import type { RateUsage } from "@factory/shared/rate-limiter";
import {
  createDatabase,
  databaseVersion,
  migrateDatabase,
  openDatabase,
  type Database,
  type Step,
} from "@factory/shared/sqlite";
import { failures, startWorkLoop } from "@factory/shared/work-loop";
import { checkConfiguration } from "./adapters/configuration.ts";
import { installationFolder } from "./adapters/installation-folder.ts";
import { installationLock } from "./adapters/installation-lock.ts";
import { recordsIn, steps } from "./adapters/records.ts";
import type { AdministrationFailures } from "./api/administration-failures.ts";
import type { ConfigurationApplication } from "./api/configuration-application.ts";
import type { ConfigurationHold } from "./api/configuration-hold.ts";
import type { ConfigurationValidation } from "./api/configuration-validation.ts";
import type { ConfigurationView } from "./api/configuration-view.ts";
import type { Epoch } from "./api/epoch.ts";
import type { HarnessSettings } from "./api/harness-settings.ts";
import type { InstallationChanges } from "./api/installation-changes.ts";
import type { InstallationControl } from "./api/installation-control.ts";
import type { InstallationPreparation } from "./api/installation-preparation.ts";
import type { InstallationView } from "./api/installation-view.ts";
import type { OperatingCondition } from "./api/operating-condition.ts";
import type { PollingCadence } from "./api/polling-cadence.ts";
import type { ProviderUsage, Window } from "./api/provider-usage.ts";
import type { RecordsClosure } from "./api/records-closure.ts";
import type { ReservedReferences } from "./api/reserved-references.ts";
import type { SafeStop } from "./api/safe-stop.ts";
import type { SandboxProviders } from "./api/sandbox-providers.ts";
import type { TimeZone } from "./api/time-zone.ts";
import type { TrustSource } from "./api/trust-source.ts";
import type { Problem } from "./api/types.ts";
import { createConfigurationApplication } from "./application/configuration-application.ts";
import { createConfigurationReads } from "./application/configuration-reads.ts";
import { createConfigurationView } from "./application/configuration-view.ts";
import { createControl } from "./application/control.ts";
import { takeLock, type LockAnswer } from "./application/lock.ts";
import type { InstallationAdapters, InstallationFolder } from "./application/ports.ts";
import { createPreparation, type Socket } from "./application/preparation.ts";
import { createRecordsClosing } from "./application/records-closing.ts";
import { createWork } from "./application/work.ts";
import { stateOf } from "./domain/control.ts";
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
    | { readonly kind: "missing"; readonly reason: string }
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
      if (found.kind !== "read") return found;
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
  release: string;
  /** `records/state.json`. */
  stateFile: string;
  /** The folder of the credentials. */
  credentials: string;
  mode: "controller" | "cli";
  clock: Clock;
  log: Log;
  // By the name of the participant.
  configurationValidation: Readonly<Record<string, ConfigurationValidation>>;
  installationChanges: Readonly<Record<string, InstallationChanges>>;
  safeStop: Readonly<Record<string, SafeStop>>;
  recordsClosure: Readonly<Record<string, RecordsClosure>>;
  usage: RateUsage["usage"];
  /** The ones still open in the file: what `usage` says is only of a Controller. */
  readWindows(): Promise<readonly Window[]>;
  /** Only tells the assembly, and returns at once. */
  exit(result: "confirmed"): void;
};

export type Adapters = {
  readonly folder: InstallationFolder;
  readonly openDatabase: (path: string, steps: readonly Step[]) => Database;
};

export type Administration = {
  administrationFailures: AdministrationFailures;
  configurationApplication: ConfigurationApplication;
  configurationHold: ConfigurationHold;
  configurationView: ConfigurationView;
  epoch: Epoch;
  harnessSettings: HarnessSettings;
  installationControl: InstallationControl;
  installationView: InstallationView;
  operatingCondition: OperatingCondition;
  pollingCadence: PollingCadence;
  providerUsage: ProviderUsage;
  reservedReferences: ReservedReferences;
  sandboxProviders: SandboxProviders;
  timeZone: TimeZone;
  trustSource: TrustSource;
  /** The signal of the host: the same as `stop`, without a command nor a receipt. Repeated, changes nothing. */
  stopRequested(): void;
  /** What `createGitHub` asks at every request. */
  account(): Promise<Account>;
};

export async function createAdministration(
  deps: Deps,
  adapters: Partial<Adapters> = {},
): Promise<Administration & Lifecycle> {
  const { directory, root, release, credentials, mode, clock, log } = deps;
  const { folder = installationFolder, openDatabase: open = openDatabase } = adapters;
  const database = open(databaseIn(directory), steps);
  const participants = Object.keys(deps.installationChanges);
  const { configurations, controls, records } = recordsIn(database, participants, () =>
    clock.now(),
  );
  const now = () => textOf(clock.now());
  const epoch: Epoch = {
    current: async () => ({ kind: "known", epoch: controls.find().epoch }),
  };
  // The position of the module, which is the order in which who needs more than one takes them.
  const whileUnchanged = createMutex(1);
  const declared = {
    file: join(root, "config.yaml"),
    folder,
    check: checkConfiguration,
    configurations,
  };

  const work = createWork({ ...deps, controls, records, now });
  let loop: ReturnType<typeof startWorkLoop> | undefined;
  const wake = () => loop?.wake();
  const control = createControl({ controls, records, mode, now, wake });
  const closing = createRecordsClosing({ ...deps, folder, controls, records, now });

  return {
    administrationFailures: {
      list: async () => ({ kind: "read", failures: failures(database) }),
    },
    configurationApplication: createConfigurationApplication({
      ...declared,
      validators: Object.values(deps.configurationValidation),
      records,
      epoch,
      whileUnchanged,
      now,
      wake,
    }),
    configurationHold: {
      whileUnchanged: async (work) => ({ kind: "done", result: await whileUnchanged(work) }),
    },
    configurationView: createConfigurationView(declared),
    epoch,
    ...createConfigurationReads({ configurations, credentials }),
    ...control,
    installationControl: { ...control.installationControl, ...closing.acts },
    installationView: {
      async view() {
        const closedAt = await closing.closedAt();
        const controller = stateOf(controls.find(), mode, work.waiting());
        return { kind: "read", release, controller, closedAt };
      },
    },
    providerUsage: {
      async view() {
        if (mode === "cli") return { kind: "windows-only", windows: await deps.readWindows() };
        const { credentials, windows } = deps.usage();
        return {
          kind: "counted",
          // Without how many calls there were, which nobody shows yet.
          credentials: credentials.map(({ credential, buckets }) => ({ credential, buckets })),
          windows,
        };
      },
    },
    start() {
      loop = startWorkLoop({ ...work, database, clock, log });
    },
    stop: async () => await loop?.stop(),
    close: () => database.close(),
  };
}
