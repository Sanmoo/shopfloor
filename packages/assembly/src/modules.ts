import { join } from "node:path";
import * as administration from "@factory/administration/module";
import { usedFunctions } from "@factory/cli/module";
import { createQueries } from "@factory/queries/module";
import type { Clock } from "@factory/shared/clock";
import type { Log } from "@factory/shared/log";
import { openRateLimiter, readWindows } from "@factory/shared/rate-limiter";
import type { ModuleRecords } from "./records.ts";

/** What the assembly gives to every module, and what only some of them need. */
export type Context = {
  readonly root: string;
  readonly release: string;
  readonly mode: "controller" | "cli";
  readonly clock: Clock;
  readonly logOf: (module: string) => Log;
  /** The stop was confirmed. */
  readonly exit: (result: "confirmed") => void;
};

/** Creates the module `name`, which closes at the end, or when another one fails. */
export type Open = <Module extends administration.Lifecycle>(
  name: string,
  create: () => Promise<Module>,
) => Promise<Module>;

/** The modules of a Release, always in the order of their positions. */
export type Modules = {
  /** '<subject>.<function>' of everything the CLI may call. */
  readonly exposed: readonly string[];
  readonly records: Readonly<Record<string, ModuleRecords>>;
  create(
    context: Context,
    open: Open,
  ): Promise<
    Readonly<Record<string, administration.Lifecycle>> & {
      readonly administration: administration.Lifecycle &
        Pick<administration.Administration, "stopRequested">;
    }
  >;
};

// A new module enters in three places: here, in the questions that it answers, and in `create`.
const records = { administration };

/** Who has to answer each question of Administration. */
type Required = {
  configurationValidation: never;
  installationChanges: never;
  safeStop: never;
  recordsClosure: never;
};
type Participants = {
  [Question in keyof Required]: Record<Required[Question], administration.Deps[Question][string]>;
};

/** Of who has no database nor loop: nothing happens at any stage. */
const withoutLife: administration.Lifecycle = {
  recover: async () => undefined,
  start: () => undefined,
  stop: async () => undefined,
  close: () => undefined,
};

export const modules = {
  exposed: usedFunctions,
  records,
  async create({ root, release, mode, clock, logOf, exit }, open) {
    const folderOf = (module: keyof typeof records) => join(root, "records", module);
    const limits = join(root, "records", "provider-limits.json");
    const limiter = await openRateLimiter({ file: limits, clock, log: logOf("assembly") });
    // Who is created later enters as a function, which only looks for it when it is called.
    const participants: Participants = {
      configurationValidation: {},
      installationChanges: {},
      safeStop: {},
      recordsClosure: {},
    };

    const created = await open("administration", () =>
      administration.createAdministration({
        ...participants,
        directory: folderOf("administration"),
        root,
        release,
        stateFile: join(root, "records", "state.json"),
        credentials: join(root, "credentials"),
        mode,
        clock,
        log: logOf("administration"),
        usage: () => limiter.usage(),
        readWindows: () => readWindows(limits, clock),
        exit,
      }),
    );
    const { installationView, configurationView, providerUsage, timeZone } = created;
    const log = logOf("queries");
    const queries = {
      ...withoutLife,
      ...createQueries({ log, installationView, configurationView, providerUsage, timeZone }),
    };
    return { administration: created, queries } satisfies Record<
      keyof typeof records | "queries",
      administration.Lifecycle
    >;
  },
} satisfies Modules;
