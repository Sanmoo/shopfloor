import { join } from "node:path";
import * as administration from "@factory/administration/module";
import { usedFunctions } from "@factory/cli/module";
import * as definition from "@factory/definition/module";
import * as engineering from "@factory/engineering/module";
import * as execution from "@factory/execution/module";
import { createQueries } from "@factory/queries/module";
import * as resources from "@factory/resources/module";
import type { Clock } from "@factory/shared/clock";
import { createGitHub, type GitHub, type Send } from "@factory/shared/github";
import type { Log } from "@factory/shared/log";
import { openRateLimiter, readWindows } from "@factory/shared/rate-limiter";
import * as steering from "@factory/steering/module";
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

/** What a test of the whole Factory puts in the place of what is outside of this process. The Release gives nothing here. */
export type Adapters = {
  readonly administration: Partial<administration.Adapters>;
  readonly definition: Partial<definition.Adapters>;
  readonly resources: Partial<resources.Adapters>;
  readonly execution: Partial<execution.Adapters>;
  readonly engineering: Partial<engineering.Adapters>;
  readonly steering: Partial<steering.Adapters>;
  /** In the place of `fetch`, for GitHub. */
  readonly send: Send;
  /** What the access of each module to GitHub goes through. */
  readonly access: (github: GitHub) => GitHub;
  /** The folder that has `linux-amd64/factory-sandbox`. */
  readonly sandboxPrograms: string;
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
      readonly engineering: administration.Lifecycle;
    }
  >;
};

// A new module enters in three places: here, in the questions that it answers, and in `create`.
const records = { administration, definition, resources, execution, engineering, steering };

/** Compiled, beside `factory.mjs`. In a worktree it does not exist: only the construction of an image reads it. */
const compiledPrograms = join(import.meta.dirname, "../../../sandbox-program");

/** Who has to answer each question of Administration and of Definition. */
type RequiredParticipant = {
  configurationValidation: "definition" | "resources";
  installationChanges: "definition" | "resources" | "execution" | "engineering" | "steering";
  safeStop: "resources" | "execution";
  recordsClosure: "definition" | "resources" | "execution" | "engineering" | "steering";
  candidateValidation: "resources" | "execution" | "engineering" | "steering";
  /** With the name that it has in `candidateValidation`: Definition reads the revisions of who answers both before it asks anyone. */
  liveBindings: "steering";
};
type Participants = {
  [Question in keyof RequiredParticipant]: Record<
    RequiredParticipant[Question],
    (administration.Deps & definition.Deps)[Question][string]
  >;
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
  machineChecks: execution.machineChecks,
  async create(
    { root, release, mode, clock, logOf, exit }: Context,
    open: Open,
    adapters: Partial<Adapters> = {},
  ) {
    const { send = fetch, access = (github) => github } = adapters;
    const { sandboxPrograms = compiledPrograms } = adapters;
    const create = {
      administration: (deps: administration.Deps) =>
        administration.createAdministration(deps, adapters.administration),
      definition: (deps: definition.Deps) => definition.createDefinition(deps, adapters.definition),
      resources: (deps: resources.Deps) => resources.createResources(deps, adapters.resources),
      execution: (deps: execution.Deps) => execution.createExecution(deps, adapters.execution),
      engineering: (deps: engineering.Deps) =>
        engineering.createEngineering(deps, adapters.engineering),
      steering: (deps: steering.Deps) => steering.createSteering(deps, adapters.steering),
    };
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
        steering: { changed: () => ofSteering.installationChanges.changed() },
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
        steering: { check: () => ofSteering.recordsClosure.check() },
      },
      candidateValidation: {
        resources: { validate: (asked) => ofResources.candidateValidation.validate(asked) },
        execution: { validate: (asked) => ofExecution.candidateValidation.validate(asked) },
        engineering: { validate: (asked) => ofEngineering.candidateValidation.validate(asked) },
        steering: { validate: (asked) => ofSteering.candidateValidation.validate(asked) },
      },
      liveBindings: {
        steering: { current: () => ofSteering.liveBindings.current() },
      },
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
        steering: {
          concluded: (asked) => ofSteering.runEndings.concluded(asked),
          ended: (asked) => ofSteering.runEndings.ended(asked),
        },
        engineering: {
          concluded: (asked) => ofEngineering.runEndings.concluded(asked),
          ended: (asked) => ofEngineering.runEndings.ended(asked),
        },
      },
    };

    const created = await open("administration", () =>
      create.administration({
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
    const github = createGitHub({ limiter, clock, send, account: () => created.account() });
    const ofDefinition = await open("definition", () =>
      create.definition({
        ...participants,
        directory: folderOf("definition"),
        clock,
        log: logOf("definition"),
        github: access(github.of("definition")),
        epoch: created.epoch,
        operatingCondition: created.operatingCondition,
        configurationHold: created.configurationHold,
        trustSource: created.trustSource,
        reservedReferences: created.reservedReferences,
      }),
    );
    const ofResources = await open("resources", () =>
      create.resources({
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
        slotChanges: { changed: () => ofSteering.slotChanges.changed() },
        resourceChanges,
      }),
    );
    const ofExecution = await open("execution", () =>
      create.execution({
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
        advanceAuthorization: {
          steering: { check: (asked) => ofSteering.advanceAuthorization.check(asked) },
        },
        ticketReading: {
          steering: { read: (asked) => ofSteering.ticketReading.read(asked) },
        },
        runEvents: {
          steering: {
            stopOpened: (asked) => ofSteering.runEvents.stopOpened(asked),
            stopResolved: (asked) => ofSteering.runEvents.stopResolved(asked),
            environmentNeeded: (asked) => ofSteering.runEvents.environmentNeeded(asked),
            environmentReleased: (asked) => ofSteering.runEvents.environmentReleased(asked),
          },
        },
        ...aroundRuns,
      }),
    );
    const ofEngineering = await open("engineering", () =>
      create.engineering({
        directory: folderOf("engineering"),
        off: [],
        clock,
        log: logOf("engineering"),
        github: access(github.of("engineering")),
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
          workAuthorization: {
            forRunEffect: (asked) => ofSteering.workAuthorization.forRunEffect(asked),
          },
          observedIntegration: {
            integrated: (fact) => ofSteering.observedIntegration.integrated(fact),
            integratedElsewhere: (fact) => ofSteering.observedIntegration.integratedElsewhere(fact),
          },
        },
      }),
    );
    // Every module before it asks it for something: without its type here, TypeScript would go round in circles.
    const ofSteering: steering.Module & steering.Lifecycle = await open("steering", () =>
      create.steering({
        directory: folderOf("steering"),
        mode,
        off: [],
        clock,
        log: logOf("steering"),
        github: access(github.of("steering")),
        administration: {
          operatingCondition: created.operatingCondition,
          pollingCadence: created.pollingCadence,
          epoch: created.epoch,
        },
        definition: {
          definitionContent: ofDefinition.definitionContent,
          definitionBinding: ofDefinition.definitionBinding,
        },
        resources: { slots: ofResources.slots },
        execution: {
          workRuns: ofExecution.workRuns,
          runControl: ofExecution.runControl,
          runReserve: ofExecution.runReserve,
          stopActs: ofExecution.stopActs,
          runUnits: ofExecution.runUnits,
          runSituation: ofExecution.runSituation,
        },
        engineering: {
          workUnits: ofEngineering.workUnits,
          changeActs: ofEngineering.changeActs,
          changeSituation: ofEngineering.changeSituation,
          readinessSituation: ofEngineering.readinessSituation,
          preservationRisk: ofEngineering.preservationRisk,
          pullRequestIntegration: ofEngineering.pullRequestIntegration,
          pullRequestActs: ofEngineering.pullRequestActs,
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
        runHistory: ofExecution.runHistory,
        runSituation: ofExecution.runSituation,
        ownerResources: ofResources.ownerResources,
        changeSituation: ofEngineering.changeSituation,
        readinessSituation: ofEngineering.readinessSituation,
        engineeringFailures: ofEngineering.engineeringFailures,
        steeringFailures: ofSteering.steeringFailures,
        ticketSituation: ofSteering.ticketSituation,
        workSituation: ofSteering.workSituation,
      }),
    };
    return {
      administration: created,
      definition: ofDefinition,
      resources: ofResources,
      execution: ofExecution,
      engineering: ofEngineering,
      steering: ofSteering,
      queries,
    } satisfies Record<keyof typeof records | "queries", administration.Lifecycle>;
  },
} satisfies Modules;
