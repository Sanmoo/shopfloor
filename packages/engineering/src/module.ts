import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Epoch } from "@factory/administration/api/epoch";
import type { InstallationChanges } from "@factory/administration/api/installation-changes";
import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { PollingCadence } from "@factory/administration/api/polling-cadence";
import type { RecordsClosure } from "@factory/administration/api/records-closure";
import type { CandidateValidation } from "@factory/definition/api/candidate-validation";
import type { DefinitionContent } from "@factory/definition/api/definition-content";
import type { ChangeAroundActivity } from "@factory/execution/api/change-around-activity";
import type { ChangeTools } from "@factory/execution/api/change-tools";
import type { NativeAnswers } from "@factory/execution/api/native-answers";
import type { PublishActivity } from "@factory/execution/api/publish-activity";
import type { RunEndings } from "@factory/execution/api/run-endings";
import type { DeclarationCheck } from "@factory/resources/api/declaration-check";
import type { ResourceChanges } from "@factory/resources/api/resource-changes";
import type { SandboxOperation } from "@factory/resources/api/sandbox-operation";
import type { SandboxPreservation } from "@factory/resources/api/sandbox-preservation";
import type { SandboxSituation } from "@factory/resources/api/sandbox-situation";
import { textOf, type Clock } from "@factory/shared/clock";
import { runGit } from "@factory/shared/command";
import type { GitHub } from "@factory/shared/github";
import type { Log } from "@factory/shared/log";
import {
  createDatabase,
  databaseVersion,
  migrateDatabase,
  openDatabase,
  type Database,
  type Step,
} from "@factory/shared/sqlite";
import { failures, startWorkLoop } from "@factory/shared/work-loop";
import { createCandidateTargets } from "./adapters/candidate-targets.ts";
import { createCodeHost } from "./adapters/code-host.ts";
import { createCommitExports } from "./adapters/commit-exports.ts";
import { createCommittedFiles } from "./adapters/committed-files.ts";
import { createDefinitionFiles } from "./adapters/definition-files.ts";
import {
  answersIn,
  changesIn,
  commentsIn,
  cycleIn,
  publicationsIn,
  pullRequestsIn,
  receiptsIn,
  repositoriesIn,
  steps,
} from "./adapters/records.ts";
import { createPullRequestReadings } from "./adapters/pull-request-readings.ts";
import { createLocalRepositories } from "./adapters/repositories.ts";
import { createSandboxWorkspace } from "./adapters/sandbox-workspace.ts";
import { createTargets } from "./adapters/targets.ts";
import type { ChangeActs } from "./api/change-acts.ts";
import type { ChangeSituation } from "./api/change-situation.ts";
import type { ChangeExport } from "./api/change-export.ts";
import type { EngineeringFailures } from "./api/engineering-failures.ts";
import type { ObservedIntegration } from "./api/observed-integration.ts";
import type { PreservationRisk } from "./api/preservation-risk.ts";
import type { PullRequestActs } from "./api/pull-request-acts.ts";
import type { PullRequestIntegration } from "./api/pull-request-integration.ts";
import type { WorkAuthorization } from "./api/work-authorization.ts";
import type { ReadinessSituation } from "./api/readiness-situation.ts";
import type { WorkUnits } from "./api/work-units.ts";
import { createWaiting, createWithDeadline } from "./adapters/waiting.ts";
import { createAdvance } from "./application/advance.ts";
import { createBringTarget } from "./application/bring-target.ts";
import { createCandidateValidation } from "./application/candidate-validation.ts";
import { createChangeActs } from "./application/change-acts.ts";
import { createChangeExport } from "./application/change-export.ts";
import { createComment } from "./application/comment.ts";
import { createCopies } from "./application/copies.ts";
import { createCopyCode } from "./application/copy-code.ts";
import { createDebts } from "./application/debts.ts";
import { createDetermine } from "./application/determine.ts";
import { createEffectiveDeclaration } from "./application/effective-declaration.ts";
import { createEpisodes } from "./application/episodes.ts";
import { createFindWhatCame } from "./application/find-what-came.ts";
import { createInTurn } from "./application/in-turn.ts";
import { createInspect } from "./application/inspect.ts";
import { createObserve } from "./application/observe.ts";
import { createOpenPullRequest } from "./application/open-pull-request.ts";
import { createPrepare } from "./application/prepare.ts";
import { createPreservationRisk } from "./application/preservation-risk.ts";
import { createPreserve } from "./application/preserve.ts";
import { createPublishActivity } from "./application/publish-activity.ts";
import { createPullRequestIntegration } from "./application/pull-request-integration.ts";
import { createReadPullRequests } from "./application/read-pull-requests.ts";
import { createReceiving } from "./application/receiving.ts";
import { createRecordsClosure } from "./application/records-closure.ts";
import { createRequestPreservation } from "./application/request-preservation.ts";
import { createResourceChanges } from "./application/resource-changes.ts";
import { createRunEndings } from "./application/run-endings.ts";
import { createSendBranch } from "./application/send-branch.ts";
import { createSettle } from "./application/settle.ts";
import { createSituations } from "./application/situations.ts";
import { createThreeSteps } from "./application/three-steps.ts";
import { createWorkUnits } from "./application/work-units.ts";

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

/** What is built and still off. */
export type Off = never;

export type Deps = {
  /** `records/engineering`. */
  directory: string;
  off: readonly Off[];
  clock: Clock;
  log: Log;
  /** `of("engineering")`. */
  github: GitHub;
  administration: {
    operatingCondition: OperatingCondition;
    pollingCadence: PollingCadence;
    epoch: Epoch;
  };
  definition: { definitionContent: DefinitionContent };
  resources: {
    declarationCheck: DeclarationCheck;
    sandboxOperation: SandboxOperation;
    sandboxSituation: SandboxSituation;
    sandboxPreservation: SandboxPreservation;
  };
  execution: { nativeAnswers: NativeAnswers };
  steering: { workAuthorization: WorkAuthorization; observedIntegration: ObservedIntegration };
};

export type Adapters = {
  readonly openDatabase: (path: string, steps: readonly Step[]) => Database;
  readonly runGit: typeof runGit;
};

export type Module = {
  workUnits: WorkUnits;
  engineeringFailures: EngineeringFailures;
  preservationRisk: PreservationRisk;
  changeSituation: ChangeSituation;
  readinessSituation: ReadinessSituation;
  changeActs: ChangeActs;
  changeExport: ChangeExport;
  installationChanges: InstallationChanges;
  recordsClosure: RecordsClosure;
  candidateValidation: CandidateValidation;
  changeAroundActivity: ChangeAroundActivity;
  changeTools: ChangeTools;
  runEndings: RunEndings;
  resourceChanges: ResourceChanges;
  publishActivity: PublishActivity;
  pullRequestActs: PullRequestActs;
  pullRequestIntegration: PullRequestIntegration;
};

export async function createEngineering(
  deps: Deps,
  adapters: Partial<Adapters> = {},
): Promise<Module & Lifecycle> {
  const { directory, clock, log, github, administration, definition, resources } = deps;
  const { openDatabase: open = openDatabase, runGit: run = runGit } = adapters;
  const database = open(databaseIn(directory), steps);
  const changes = changesIn(database, clock);
  const publications = publicationsIn(database, clock);
  const pullRequests = pullRequestsIn(database, clock);
  const comments = commentsIn(database, clock);
  const records = repositoriesIn(database);
  const repositories = createLocalRepositories({ directory, github, log, runGit: run });
  const stopping = new AbortController();
  const committedFiles = createCommittedFiles({
    directory,
    log,
    runGit: run,
    stopping: stopping.signal,
  });
  let loop: ReturnType<typeof startWorkLoop> | undefined;
  const now = () => textOf(clock.now());
  const endsWithin = createWaiting(clock, stopping.signal);
  const copies = createCopies({
    ...administration,
    records,
    repositories,
    now,
    endsWithin,
    wake: (object) => loop?.wake(object),
  });
  const answers = answersIn(database);
  const incoming = join(directory, "incoming");
  const definitionFiles = createDefinitionFiles({ ...definition, incoming });
  const bringTarget = createBringTarget({
    changes,
    records,
    targets: createTargets({ github, log }),
    repositories,
    copies,
    stopping: stopping.signal,
  });
  // The same for all: they work in the same sandboxes.
  const inTurn = createInTurn();
  const threeSteps = createThreeSteps(clock, stopping.signal);
  const workspace = createSandboxWorkspace({ ...resources, log });
  const debts = createDebts({ ...resources, changes });
  const episodes = createEpisodes({
    changes,
    debts,
    newId: randomUUID,
    now,
    stopping: stopping.signal,
  });
  const received = { bringTarget, repositories, workspace, stopping: stopping.signal };
  // The start does not wait for a second try.
  const findWhatCame = createFindWhatCame({
    changes,
    receiving: createReceiving({ ...received, threeSteps: (step) => step() }),
    onFailure: (about, error) => log({ code: "work-not-looked-for", ...about, error }),
  });
  const codeHost = createCodeHost({ directory, github, log, runGit: run });
  const settle = createSettle({ changes, publications, pullRequests });
  const publishing = { publications, changes, settle, now };
  const newMarker = () => randomUUID().slice(-12);
  const wake = (object: string) => loop?.wake(object);
  const comment = createComment({
    ...administration,
    changes,
    publications,
    pullRequests,
    comments,
    codeHost,
    newMarker,
    now,
    wake,
  });
  const publishActivity = createPublishActivity({
    ...publishing,
    ...deps.execution,
    advance: createAdvance({
      ...publishing,
      ...administration,
      ...definition,
      ...deps.steering,
      repositories,
      codeHost,
      sendBranch: createSendBranch(codeHost),
      openPullRequest: createOpenPullRequest({
        codeHost,
        newMarker,
        now,
      }),
    }),
    wake: (object) => loop?.wake(object),
  });
  const readings = createPullRequestReadings({ github, log });
  const readPullRequests = createReadPullRequests({
    pullRequests,
    readings,
    onFailure: (unit, error) => log({ code: "pull-request-not-recorded", unit, error }),
    now,
  });
  const cycleRecords = cycleIn(database);
  const cycles = createObserve({
    ...administration,
    pullRequests,
    cycles: cycleRecords,
    readings,
    readPullRequests,
    now,
  });
  const determine = createDetermine({
    ...administration,
    ...deps.steering,
    changes,
    pullRequests,
    cycles: cycleRecords,
    repositories,
    wake: (object) => loop?.wake(object),
  });
  const around = {
    ...resources,
    changes,
    publications,
    answers,
    workspace,
    inTurn,
    threeSteps,
    debts,
    episodes,
    receiving: createReceiving({ ...received, threeSteps }),
    newId: randomUUID,
    now,
    stopping: stopping.signal,
  };
  const { preserve, again } = createPreserve(around);
  const pullRequestIntegration = createPullRequestIntegration({
    ...administration,
    changes,
    publications,
    pullRequests,
    settle,
    readPullRequests,
    determine,
    onFailure: (unit, error) => log({ code: "integration-not-determined", unit, error }),
    now,
    stopping: stopping.signal,
  });
  const changeActs = createChangeActs({
    ...administration,
    changes,
    publications,
    pullRequests,
    comments,
    receipts: receiptsIn(database),
    settle,
    preserve: { again },
    integration: pullRequestIntegration,
    now,
    wake,
  });
  const changeExport = createChangeExport({
    changes,
    repositories,
    commitExports: createCommitExports({
      directory,
      log,
      runGit: run,
      stopping: stopping.signal,
    }),
  });
  /** Until the last export ends. Cut in the middle, it still has to delete what it wrote in the folder of a person. */
  let exported: Promise<void> = Promise.resolve();
  return {
    workUnits: createWorkUnits({
      ...definition,
      changes,
      keepEnd: (unit) => comment.keepEnd(unit),
    }),
    engineeringFailures: {
      list: async () => ({
        kind: "read",
        failures: failures(database),
        unreadable: [
          ...changes.damaged().map((id) => ({ what: "a Mudança", id })),
          ...publications.damaged().map((id) => ({ what: "a Publicação", id })),
          ...pullRequests.damaged().map((id) => ({ what: "o PR", id })),
          ...comments.damaged().map((id) => ({ what: "o comentário", id })),
        ],
      }),
    },
    installationChanges: {
      // Every act reads what it needs when it runs.
      async changed() {
        loop?.wake();
        return { kind: "noted" };
      },
    },
    candidateValidation: createCandidateValidation({
      ...definition,
      ...resources,
      withDeadline: createWithDeadline(clock, stopping.signal),
      targets: createCandidateTargets({ incoming, github, log, runGit: run }),
      definitionFiles,
    }),
    changeAroundActivity: {
      effectiveDeclaration: createEffectiveDeclaration({
        ...resources,
        changes,
        answers,
        bringTarget,
        repositories,
        committedFiles,
        definitionFiles,
      }),
      prepare: createPrepare({
        ...around,
        records,
        bringTarget,
        repositories,
      }),
      inspect: createInspect(around),
      preserve,
      copyCode: createCopyCode({ changes, repositories, bringTarget, committedFiles }),
    },
    changeTools: {
      requestPreservation: createRequestPreservation({
        ...around,
        elapsed: () => clock.elapsed(),
        endsWithin,
      }),
    },
    preservationRisk: createPreservationRisk(around),
    ...createSituations({
      changes,
      publications,
      pullRequests,
      comments,
      nextCycleAt: cycles.nextAt,
      now,
    }),
    changeExport: {
      exportCommits(asked) {
        const answer = changeExport.exportCommits(asked);
        exported = Promise.allSettled([exported, answer]).then(() => undefined);
        return answer;
      },
    },
    runEndings: createRunEndings(around),
    resourceChanges: createResourceChanges(around),
    publishActivity,
    pullRequestActs: comment.acts,
    pullRequestIntegration,
    changeActs: changeActs.acts,
    recordsClosure: createRecordsClosure({ changes, publications, pullRequests, comments }),
    async recover() {
      await repositories.recover();
      await findWhatCame();
    },
    start() {
      loop = startWorkLoop({
        objects: () => [
          ...cycles.objects(),
          ...determine.objects(),
          ...comment.objects(),
          ...copies.objects(),
          ...debts.objects(),
          ...changeActs.objects(),
          ...publishActivity.objects(),
        ],
        plan(object, instant) {
          if (cycles.isOf(object)) return cycles.plan();
          if (determine.isOf(object)) return determine.plan(object);
          if (comment.isOf(object)) return comment.plan(object);
          if (debts.isOf(object)) return debts.plan(object);
          if (changeActs.isOf(object)) return changeActs.plan(object);
          return publishActivity.isOf(object)
            ? publishActivity.plan(object, instant)
            : copies.plan(object, instant);
        },
        database,
        clock,
        log,
      });
    },
    async stop() {
      stopping.abort();
      await Promise.all([loop?.stop(), exported]);
    },
    close: () => database.close(),
  };
}
