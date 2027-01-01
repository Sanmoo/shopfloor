import { join } from "node:path";
import * as administration from "@factory/administration/module";
import { usedFunctions } from "@factory/cli/module";
import * as definition from "@factory/definition/module";
import * as engineering from "@factory/engineering/module";
import * as execution from "@factory/execution/module";
import { createQueries } from "@factory/queries/module";
import * as resources from "@factory/resources/module";
import type { Clock } from "@factory/shared/clock";
import { createGitHub } from "@factory/shared/github";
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
  /** What the machine lacks for them to work: one text for each. */
  readonly machineChecks: () => Promise<readonly string[]>;
  create(
    context: Context,
    open: Open,
  ): Promise<
    Readonly<Record<string, administration.Lifecycle>> & {
      readonly administration: administration.Lifecycle &
        Pick<administration.Administration, "stopRequested">;
      readonly execution: administration.Lifecycle &
        Pick<execution.Execution, "appliedDefinitionChecks">;
    }
  >;
};

// A new module enters in three places: here, in the questions that it answers, and in `create`.
const records = { administration, definition, resources, execution, engineering };

/** Compiled, beside `factory.mjs`. In a worktree it does not exist: only the construction of an image reads it. */
const sandboxPrograms = join(import.meta.dirname, "../../../sandbox-program");

/** Who has to answer each question of Administration and of Definition. */
type RequiredParticipant = {
  configurationValidation: "definition" | "resources";
  installationChanges: "definition" | "resources" | "execution" | "engineering";
  safeStop: "resources" | "execution";
  recordsClosure: "definition" | "resources" | "execution" | "engineering";
  candidateValidation: "resources" | "execution" | "engineering";
  liveBindings: never;
};
type Participants = {
  [Question in keyof RequiredParticipant]: Record<
    RequiredParticipant[Question],
    (administration.Deps & definition.Deps)[Question][string]
  >;
};

/** In the place of a contract of a module that this Release does not have yet. It never answers: whatever is called in it throws.
 *  `module`: only those ones, so that none is forgotten when its module comes. */
const missing = <Contract extends object>(module: "Steering") =>
  new Proxy({} as Contract, {
    get: () => () => Promise.reject(new Error(`this Release does not have ${module}`)),
  });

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
  machineChecks: execution.machineChecks,
  async create({ root, release, mode, clock, logOf, exit }, open) {
    const folderOf = (module: keyof typeof records) => join(root, "records", module);
    const limits = join(root, "records", "provider-limits.json");
    const limiter = await openRateLimiter({ file: limits, clock, log: logOf("assembly") });
    // Who is created later enters as a function, which only looks for it when it is called.
    const participants: Participants = {
      configurationValidation: {
        definition: { validate: (asked) => ofDefinition.configurationValidation.validate(asked) },
        resources: { validate: (asked) => ofResources.configurationValidation.validate(asked) },
      },
      installationChanges: {
        definition: { changed: () => ofDefinition.installationChanges.changed() },
        resources: { changed: () => ofResources.installationChanges.changed() },
        execution: { changed: () => ofExecution.installationChanges.changed() },
        engineering: { changed: () => ofEngineering.installationChanges.changed() },
      },
      safeStop: {
        resources: { check: () => ofResources.safeStop.check() },
        execution: { check: () => ofExecution.safeStop.check() },
      },
      recordsClosure: {
        definition: { check: () => ofDefinition.recordsClosure.check() },
        resources: { check: () => ofResources.recordsClosure.check() },
        execution: { check: () => ofExecution.recordsClosure.check() },
        engineering: { check: () => ofEngineering.recordsClosure.check() },
      },
      candidateValidation: {
        resources: { validate: (asked) => ofResources.candidateValidation.validate(asked) },
        execution: { validate: (asked) => ofExecution.candidateValidation.validate(asked) },
        engineering: { validate: (asked) => ofEngineering.candidateValidation.validate(asked) },
      },
      liveBindings: {},
    };
    const resourceChanges: resources.Deps["resourceChanges"] = {
      execution: { changed: (asked) => ofExecution.resourceChanges.changed(asked) },
      engineering: { changed: (asked) => ofEngineering.resourceChanges.changed(asked) },
    };
    const aroundRuns: Pick<
      execution.Deps,
      "changeAroundActivity" | "changeTools" | "publishActivity" | "runEndings"
    > = {
      changeAroundActivity: {
        engineering: {
          effectiveDeclaration: (asked) =>
            ofEngineering.changeAroundActivity.effectiveDeclaration(asked),
          prepare: (asked) => ofEngineering.changeAroundActivity.prepare(asked),
          copyCode: (asked) => ofEngineering.changeAroundActivity.copyCode(asked),
          inspect: (asked) => ofEngineering.changeAroundActivity.inspect(asked),
          preserve: (asked) => ofEngineering.changeAroundActivity.preserve(asked),
        },
      },
      changeTools: {
        engineering: {
          requestPreservation: (asked) => ofEngineering.changeTools.requestPreservation(asked),
        },
      },
      publishActivity: {
        engineering: {
          request: (asked) => ofEngineering.publishActivity.request(asked),
          state: (asked) => ofEngineering.publishActivity.state(asked),
        },
      },
      runEndings: {
        steering: missing("Steering"),
        engineering: {
          concluded: (asked) => ofEngineering.runEndings.concluded(asked),
          ended: (asked) => ofEngineering.runEndings.ended(asked),
        },
      },
    };

    const created = await open("administration", () =>
      administration.createAdministration({
        ...participants,
        directory: folderOf("administration"),
        root,
        release,
        mode,
        clock,
        log: logOf("administration"),
        usage: () => limiter.usage(),
        readWindows: () => readWindows(limits, clock),
        exit,
      }),
    );
    const github = createGitHub({ limiter, clock, account: () => created.account() });
    const ofDefinition = await open("definition", () =>
      definition.createDefinition({
        ...participants,
        directory: folderOf("definition"),
        clock,
        log: logOf("definition"),
        github: github.of("definition"),
        epoch: created.epoch,
        operatingCondition: created.operatingCondition,
        configurationHold: created.configurationHold,
        trustSource: created.trustSource,
        reservedReferences: created.reservedReferences,
      }),
    );
    const ofResources = await open("resources", () =>
      resources.createResources({
        directory: folderOf("resources"),
        credentials: join(root, "credentials"),
        sandboxPrograms,
        clock,
        log: logOf("resources"),
        operatingCondition: created.operatingCondition,
        configurationHold: created.configurationHold,
        sandboxProviders: created.sandboxProviders,
        reservedReferences: created.reservedReferences,
        epoch: created.epoch,
        definitionContent: ofDefinition.definitionContent,
        slotChanges: missing("Steering"),
        resourceChanges,
      }),
    );
    const ofExecution = await open("execution", () =>
      execution.createExecution({
        directory: folderOf("execution"),
        clock,
        log: logOf("execution"),
        operatingCondition: created.operatingCondition,
        harnessSettings: created.harnessSettings,
        definitionContent: ofDefinition.definitionContent,
        modelQueue: ofDefinition.modelQueue,
        images: ofResources.images,
        sandboxes: ofResources.sandboxes,
        sandboxOperation: ofResources.sandboxOperation,
        sandboxSituation: ofResources.sandboxSituation,
        accessGrants: ofResources.accessGrants,
        advanceAuthorization: { steering: missing("Steering") },
        ticketReading: { steering: missing("Steering") },
        runEvents: { steering: missing("Steering") },
        ...aroundRuns,
      }),
    );
    const ofEngineering = await open("engineering", () =>
      engineering.createEngineering({
        directory: folderOf("engineering"),
        off: [],
        clock,
        log: logOf("engineering"),
        github: github.of("engineering"),
        administration: {
          operatingCondition: created.operatingCondition,
          pollingCadence: created.pollingCadence,
          epoch: created.epoch,
        },
        definition: { definitionContent: ofDefinition.definitionContent },
        resources: {
          declarationCheck: ofResources.declarationCheck,
          sandboxOperation: ofResources.sandboxOperation,
          sandboxSituation: ofResources.sandboxSituation,
          sandboxPreservation: ofResources.sandboxPreservation,
        },
        execution: { nativeAnswers: ofExecution.nativeAnswers },
        steering: {
          workAuthorization: missing("Steering"),
          observedIntegration: missing("Steering"),
        },
      }),
    );
    const { administrationFailures, installationView, configurationView } = created;
    const { providerUsage, timeZone } = created;
    const { definitionStatus } = ofDefinition;
    const { slotOccupation, imageList, resourceAttention, resourceFailures } = ofResources;
    const log = logOf("queries");
    const queries = {
      ...withoutLife,
      ...createQueries({
        log,
        administrationFailures,
        installationView,
        configurationView,
        definitionStatus,
        providerUsage,
        timeZone,
        slotOccupation,
        imageList,
        resourceAttention,
        resourceFailures,
        executionFailures: ofExecution.executionFailures,
      }),
    };
    return {
      administration: created,
      definition: ofDefinition,
      resources: ofResources,
      execution: ofExecution,
      engineering: ofEngineering,
      queries,
    } satisfies Record<keyof typeof records | "queries", administration.Lifecycle>;
  },
} satisfies Modules;
