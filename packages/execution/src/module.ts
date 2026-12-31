import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { InstallationChanges } from "@factory/administration/api/installation-changes";
import type { HarnessSettings } from "@factory/administration/api/harness-settings";
import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { CandidateValidation } from "@factory/definition/api/candidate-validation";
import type { RecordsClosure } from "@factory/administration/api/records-closure";
import type { SafeStop } from "@factory/administration/api/safe-stop";
import type { DefinitionContent } from "@factory/definition/api/definition-content";
import type { ModelQueue } from "@factory/definition/api/model-queue";
import type { AccessGrants } from "@factory/resources/api/access-grants";
import type { ResourceChanges } from "@factory/resources/api/resource-changes";
import type { Images } from "@factory/resources/api/images";
import type { SandboxOperation } from "@factory/resources/api/sandbox-operation";
import type { SandboxSituation } from "@factory/resources/api/sandbox-situation";
import type { Sandboxes } from "@factory/resources/api/sandboxes";
import { textOf, type Clock } from "@factory/shared/clock";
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
import { hasClaudeCode } from "./adapters/agent-process/bridge.ts";
import { alarmsOf } from "./adapters/alarm.ts";
import { agentFolders } from "./adapters/agent-process/folders.ts";
import { checkIsolation } from "./adapters/agent-process/machine-checks.ts";
import { agentMaterials } from "./adapters/agent-process/materials.ts";
import { agentProcesses } from "./adapters/agent-process/processes.ts";
import { agentSessions } from "./adapters/agent-process/sessions.ts";
import { release } from "./adapters/agent-process/space.ts";
import { modelCatalog } from "./adapters/pi/catalog.ts";
import { recordsIn, runsIn, steps } from "./adapters/records.ts";
import { openSessionStore } from "./adapters/session-store.ts";
import type { AdvanceAuthorization } from "./api/advance-authorization.ts";
import type { ChangeAroundActivity } from "./api/change-around-activity.ts";
import type { ChangeTools } from "./api/change-tools.ts";
import type { ExecutionFailures } from "./api/execution-failures.ts";
import type { NativeAnswers } from "./api/native-answers.ts";
import type { PublishActivity } from "./api/publish-activity.ts";
import type { RunControl } from "./api/run-control.ts";
import type { RunEndings } from "./api/run-endings.ts";
import type { RunEvents } from "./api/run-events.ts";
import type { RunHistory } from "./api/run-history.ts";
import type { RunReserve } from "./api/run-reserve.ts";
import type { RunSessions } from "./api/run-sessions.ts";
import type { RunSituation } from "./api/run-situation.ts";
import type { RunUnits } from "./api/run-units.ts";
import type { StopActs } from "./api/stop-acts.ts";
import type { TicketReading } from "./api/ticket-reading.ts";
import type { WorkRuns } from "./api/work-runs.ts";
import { createAccept } from "./application/accept.ts";
import type { AgentProcesses, AgentSessions, ModelCatalog } from "./application/agent-port.ts";
import { createAppliedDefinitionChecks } from "./application/applied-definition-checks.ts";
import { createAuthorize } from "./application/authorize.ts";
import { createCandidateValidation } from "./application/candidate-validation.ts";
import { createCease } from "./application/cease.ts";
import { createChooseProfile } from "./application/choose-profile.ts";
import { createCompareQueues, queuesObject } from "./application/compare-queues.ts";
import { createDefects } from "./application/defects.ts";
import { createDeliver } from "./application/deliver.ts";
import { createExecutionFailures } from "./application/execution-failures.ts";
import { environmentsInUse } from "./application/in-use.ts";
import { createLookAtSession, createRunSessions } from "./application/kept-sessions.ts";
import { createLeave } from "./application/leave.ts";
import type { Supervisors } from "./application/ports.ts";
import { createNativeAnswers } from "./application/native-answers.ts";
import { createParticipation } from "./application/participation.ts";
import { createProvideEnvironment } from "./application/provide-environment.ts";
import { createPublish } from "./application/publish.ts";
import { createQuotas } from "./application/quotas.ts";
import { recover } from "./application/recover.ts";
import { createRetryQuota } from "./application/retry-quota.ts";
import { createRunHistory } from "./application/run-history.ts";
import { createRunOrders } from "./application/run-orders.ts";
import { createRunSituation } from "./application/run-situation.ts";
import { createStartAgent } from "./application/start-agent.ts";
import { createStopActs } from "./application/stop-acts.ts";
import { createSupervision } from "./application/supervisor.ts";
import { noticing } from "./application/telling.ts";
import { createWorkRuns } from "./application/work-runs.ts";
import { createWork } from "./application/work.ts";

/** Whether this machine can isolate an agent: one text for each refusal. None: it can. */
export const machineChecks = (): Promise<readonly string[]> => checkIsolation();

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
  /** `records/execution`. */
  directory: string;
  clock: Clock;
  log: Log;
  operatingCondition: OperatingCondition;
  harnessSettings: HarnessSettings;
  definitionContent: DefinitionContent;
  modelQueue: ModelQueue;
  images: Images;
  sandboxes: Sandboxes;
  sandboxOperation: SandboxOperation;
  sandboxSituation: SandboxSituation;
  accessGrants: AccessGrants;
  advanceAuthorization: { steering: AdvanceAuthorization };
  ticketReading: { steering: TicketReading };
  changeAroundActivity: { engineering: ChangeAroundActivity };
  changeTools: { engineering: ChangeTools };
  publishActivity: { engineering: PublishActivity };
  runEvents: { steering: RunEvents };
  runEndings: { steering: RunEndings; engineering: RunEndings };
};

export type Adapters = {
  readonly openDatabase: (path: string, steps: readonly Step[]) => Database;
  readonly catalog: ModelCatalog;
  readonly hasClaudeCode: () => boolean;
  readonly agents: { readonly processes: AgentProcesses; readonly sessions: AgentSessions };
};

export type Execution = {
  workRuns: WorkRuns;
  runControl: RunControl;
  runReserve: RunReserve;
  runUnits: RunUnits;
  stopActs: StopActs;
  nativeAnswers: NativeAnswers;
  runSituation: RunSituation;
  runHistory: RunHistory;
  runSessions: RunSessions;
  executionFailures: ExecutionFailures;
  candidateValidation: CandidateValidation;
  /** What the applied Definition needs and is not here: one text for each. The start is refused with them. None: it may go on. */
  appliedDefinitionChecks: () => Promise<readonly string[]>;
  // What Administration asks.
  installationChanges: InstallationChanges;
  safeStop: SafeStop;
  recordsClosure: RecordsClosure;
  // What Resources tells.
  resourceChanges: ResourceChanges;
};

export async function createExecution(
  deps: Deps,
  {
    openDatabase: open = openDatabase,
    catalog = modelCatalog,
    hasClaudeCode: isInstalled = hasClaudeCode,
    agents = { processes: agentProcesses(deps), sessions: agentSessions(deps.directory) },
  }: Partial<Adapters> = {},
): Promise<Execution & Lifecycle> {
  const { directory, clock, log } = deps;
  const sessions = await openSessionStore(join(directory, "contents"));
  const database = open(databaseIn(directory), steps);
  const now = () => textOf(clock.now());
  const runs = noticing(runsIn(database, clock), now);
  const records = recordsIn(database);
  const folders = agentFolders(directory);
  const supervisors: Supervisors = new Map();
  const inUse = environmentsInUse();
  const newId = () => randomUUID();
  let loop: ReturnType<typeof startWorkLoop> | undefined;
  /** Without an object: something new to do with any of them. */
  const wake = (object?: string) => loop?.wake(object);
  const cease = createCease({
    ...deps,
    runs,
    supervisors,
    processes: agents.processes,
    agentSessions: agents.sessions,
    sessions,
    folders,
    newId,
    now,
    sleep: (ms, signal) => clock.sleep(ms, signal),
    wake,
  });
  const materials = agentMaterials(deps);
  const setAlarm = alarmsOf(clock);
  const quotas = createQuotas({ records, now });
  const authorize = createAuthorize(deps);
  const chooseProfile = createChooseProfile({ ...deps, quotas, catalog });
  const supervise = createSupervision({
    ...deps,
    runs,
    processes: agents.processes,
    quotas,
    changeTools: deps.changeTools.engineering,
    ticketReading: deps.ticketReading.steering,
    elapsed: () => clock.elapsed(),
    setAlarm,
    report: log,
    now,
    newId,
    wake,
  });
  const startAgent = createStartAgent({
    ...deps,
    runs,
    supervisors,
    supervise,
    authorize,
    chooseProfile,
    materials,
    sessions,
    agentSessions: agents.sessions,
    setAlarm,
    newId,
    now,
  });
  const work = createWork({
    ...deps,
    materials,
    runs,
    supervisors,
    inUse,
    authorize,
    chooseProfile,
    startAgent,
    newId,
    now,
  });
  const bytesOf = (text: string) => Buffer.byteLength(text);
  const accept = createAccept({ ...deps, runs, supervisors, inUse, bytesOf, newId, now, wake });
  const moment = () => ({ now: now(), newId });
  const leave = createLeave({ ...deps, runs, inUse, moment, wake });
  const deliver = createDeliver({ ...deps, runs, folders });
  const defects = createDefects({ runs, supervisors, moment, wake });
  const elapsed = () => clock.elapsed();
  const compare = createCompareQueues({ ...deps, runs, quotas, elapsed, moment, wake });
  const publish = createPublish({ ...deps, runs, authorize, moment });
  const lookAtSession = createLookAtSession({ sessions, log });
  const orders = createRunOrders({ ...deps, runs, records, supervisors, now, wake });
  return {
    ...orders,
    runControl: {
      ...orders.runControl,
      provideEnvironment: createProvideEnvironment({ ...deps, runs, wake }),
      retryQuota: createRetryQuota({ ...deps, runs, quotas, wake }),
    },
    ...createParticipation({ ...deps, runs, records, supervisors, newId, now, wake }),
    stopActs: createStopActs({ ...deps, runs, moment, wake }),
    nativeAnswers: createNativeAnswers({ runs, wake }),
    workRuns: createWorkRuns({
      ...deps,
      runs,
      records,
      bytesOf,
      newId,
      now,
      wake,
    }),
    runSituation: createRunSituation({ runs, quotas }),
    runHistory: createRunHistory({ runs, lookAtSession }),
    runSessions: createRunSessions({ runs, sessions, lookAtSession }),
    executionFailures: createExecutionFailures({
      runs,
      supervisors,
      failures: () => failures(database),
      now,
    }),
    candidateValidation: createCandidateValidation({
      ...deps,
      catalog,
      hasClaudeCode: isInstalled,
      release,
    }),
    appliedDefinitionChecks: createAppliedDefinitionChecks({
      ...deps,
      hasClaudeCode: isInstalled,
      release,
    }),
    recover: () => recover({ runs, sessions, folders }),
    start() {
      loop = startWorkLoop({
        objects: () =>
          [cease, accept, work, publish, compare, leave, deliver].flatMap(({ objects }) =>
            objects(),
          ),
        plan: (object, now) =>
          object === queuesObject
            ? compare.plan(now)
            : {
                due: [cease, accept, work, publish, leave, deliver].flatMap(
                  ({ plan }) => plan(object).due,
                ),
              },
        async exhausted(failure) {
          await defects(failure);
          leave.giveUp(failure);
        },
        database,
        clock,
        log,
      });
    },
    stop: async () => await loop?.stop(),
    close: () => database.close(),
  };
}
