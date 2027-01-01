import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Epoch } from "@factory/administration/api/epoch";
import type { InstallationChanges } from "@factory/administration/api/installation-changes";
import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { PollingCadence } from "@factory/administration/api/polling-cadence";
import type { RecordsClosure } from "@factory/administration/api/records-closure";
import type { CandidateValidation } from "@factory/definition/api/candidate-validation";
import type { DefinitionBinding } from "@factory/definition/api/definition-binding";
import type { DefinitionContent } from "@factory/definition/api/definition-content";
import type { LiveBindings } from "@factory/definition/api/live-bindings";
import type { ChangeActs } from "@factory/engineering/api/change-acts";
import type { ChangeSituation } from "@factory/engineering/api/change-situation";
import type { ObservedIntegration } from "@factory/engineering/api/observed-integration";
import type { PreservationRisk } from "@factory/engineering/api/preservation-risk";
import type { PullRequestActs } from "@factory/engineering/api/pull-request-acts";
import type { PullRequestIntegration } from "@factory/engineering/api/pull-request-integration";
import type { ReadinessSituation } from "@factory/engineering/api/readiness-situation";
import type { WorkAuthorization } from "@factory/engineering/api/work-authorization";
import type { WorkUnits } from "@factory/engineering/api/work-units";
import type { AdvanceAuthorization } from "@factory/execution/api/advance-authorization";
import type { RunControl } from "@factory/execution/api/run-control";
import type { RunEndings } from "@factory/execution/api/run-endings";
import type { RunEvents } from "@factory/execution/api/run-events";
import type { RunReserve } from "@factory/execution/api/run-reserve";
import type { RunSituation } from "@factory/execution/api/run-situation";
import type { RunUnits } from "@factory/execution/api/run-units";
import type { StopActs } from "@factory/execution/api/stop-acts";
import type { TicketReading } from "@factory/execution/api/ticket-reading";
import type { WorkRuns } from "@factory/execution/api/work-runs";
import type { SlotChanges } from "@factory/resources/api/slot-changes";
import type { Slots } from "@factory/resources/api/slots";
import { textOf, type Clock } from "@factory/shared/clock";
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
import type { SteeringFailures } from "./api/steering-failures.ts";
import type { TicketCommands } from "./api/ticket-commands.ts";
import type { TicketSituation } from "./api/ticket-situation.ts";
import type { WorkSituation } from "./api/work-situation.ts";
import { openContents, sha256 } from "./adapters/contents.ts";
import { deadlineOf } from "./adapters/deadline.ts";
import { readingRepository } from "./adapters/readings.ts";
import { cycleIn, steps, ticketsIn } from "./adapters/records.ts";
import { createTracker } from "./adapters/tracker.ts";
import { worksIn } from "./adapters/works.ts";
import { createAsk } from "./application/ask.ts";
import { createAuthorization } from "./application/authorization.ts";
import { createBirth } from "./application/birth.ts";
import { createCandidateValidation } from "./application/candidate-validation.ts";
import { createCarryOut } from "./application/carry-out.ts";
import { createCommands } from "./application/commands.ts";
import { createContest } from "./application/contest.ts";
import { createControl } from "./application/control.ts";
import { createEnter } from "./application/enter.ts";
import { createEvaluate } from "./application/evaluate.ts";
import { createIntegration } from "./application/integration.ts";
import { createLiveBindings } from "./application/live-bindings.ts";
import { createListening } from "./application/listen.ts";
import { contestObject, ofWork } from "./application/objects.ts";
import { createObserve } from "./application/observe.ts";
import { createPay } from "./application/pay.ts";
import { createPrevious } from "./application/previous.ts";
import { createRecordsClosure } from "./application/records-closure.ts";
import { createRecover } from "./application/recover.ts";
import { createRunAuthorization } from "./application/run-authorization.ts";
import { createSend } from "./application/send.ts";
import { createStart } from "./application/start.ts";
import { createSteeringFailures } from "./application/steering-failures.ts";
import { createTellOutcome } from "./application/tell-outcome.ts";
import { createTicketReading } from "./application/ticket-reading.ts";
import { createTicketSituation } from "./application/ticket-situation.ts";
import { createWork } from "./application/work.ts";
import { createWorkSituation } from "./application/work-situation.ts";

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

/** While who gave a command waits for what came of it. */
const msBetweenLooks = 200;

/** What is built and still off. */
export type Off = never;

export type Deps = {
  /** `records/steering`. */
  directory: string;
  /** `cli`: without the work loop, for who acts while no Controller runs. */
  mode: "controller" | "cli";
  off: readonly Off[];
  clock: Clock;
  log: Log;
  /** `of("steering")`. */
  github: GitHub;
  administration: {
    operatingCondition: OperatingCondition;
    pollingCadence: PollingCadence;
    epoch: Epoch;
  };
  definition: { definitionContent: DefinitionContent; definitionBinding: DefinitionBinding };
  resources: { slots: Slots };
  execution: {
    workRuns: WorkRuns;
    runControl: RunControl;
    runReserve: RunReserve;
    stopActs: StopActs;
    runUnits: RunUnits;
    runSituation: RunSituation;
  };
  engineering: {
    workUnits: WorkUnits;
    changeActs: ChangeActs;
    changeSituation: ChangeSituation;
    readinessSituation: ReadinessSituation;
    preservationRisk: PreservationRisk;
    pullRequestIntegration: PullRequestIntegration;
    pullRequestActs: PullRequestActs;
  };
};

export type Adapters = {
  readonly openDatabase: (path: string, steps: readonly Step[]) => Database;
};

export type Module = {
  ticketCommands: TicketCommands;
  ticketSituation: TicketSituation;
  workSituation: WorkSituation;
  steeringFailures: SteeringFailures;
  installationChanges: InstallationChanges;
  recordsClosure: RecordsClosure;
  slotChanges: SlotChanges;
  candidateValidation: CandidateValidation;
  liveBindings: LiveBindings;
  ticketReading: TicketReading;
  advanceAuthorization: AdvanceAuthorization;
  workAuthorization: WorkAuthorization;
  runEvents: RunEvents;
  runEndings: RunEndings;
  observedIntegration: ObservedIntegration;
  /** Not a contract: what the last readings say of a ticket with an open unit. */
  authorization: ReturnType<typeof createAuthorization>;
};

export async function createSteering(
  { directory, mode, clock, log, github, administration, definition, ...others }: Deps,
  { openDatabase: open = openDatabase }: Partial<Adapters> = {},
): Promise<Module & Lifecycle> {
  const contents = await openContents(join(directory, "contents"), log);
  const database = open(databaseIn(directory), steps);
  const tickets = ticketsIn(database, clock);
  const records = cycleIn(database);
  const works = worksIn(database, clock);
  const tracker = createTracker({ github, log });
  const now = () => textOf(clock.now());
  const { operatingCondition } = administration;
  const observe = createObserve({
    ...administration,
    ...definition,
    tickets,
    records,
    tracker,
    now,
  });
  const stopping = new AbortController();
  const within = deadlineOf(clock, stopping.signal);
  const readings = readingRepository(database, clock);
  const ticketReading = createTicketReading({
    tickets,
    records,
    readings,
    contents,
    tracker,
    operatingCondition,
    within,
  });
  const ask = createAsk(within);
  const control = createControl({
    tickets,
    records,
    works,
    operatingCondition,
    newId: randomUUID,
    now,
  });
  const shared = { tickets, records, works, control, operatingCondition, ...others, ask, now };
  const integration = createIntegration(shared);
  const readPrevious = createPrevious({
    ...shared,
    integration,
    onFailure: (ticket, error) => log({ code: "previous-not-read", ticket, error }),
  });
  const enter = createEnter({ ...shared, ...definition, readPrevious, tracker, contents });
  const evaluate = createEvaluate(shared);
  const tellOutcome = createTellOutcome(shared);
  const { isAtRisk } = tellOutcome;
  const send = createSend({ ...shared, tracker, isHeard: evaluate.isHeard, isAtRisk });
  const contest = createContest({ ...shared, newId: randomUUID });
  const giveBirth = createBirth({ tickets, works, now });
  let loop: ReturnType<typeof startWorkLoop> | undefined;
  const wake = (unit: string) => {
    evaluate.tell(unit);
    loop?.wake(`${ofWork}${unit}`);
  };
  const commands = createCommands({
    ...shared,
    mode,
    giveBirth,
    wake,
    epoch: administration.epoch,
    within,
    pause: (signal) => clock.sleep(msBetweenLooks, signal),
    onFailure: (ticket, command, error) =>
      log({ code: "command-not-decided", ticket, command, error }),
  });
  const carryOut = createCarryOut({
    ...shared,
    contents,
    evaluate,
    integration,
    epoch: administration.epoch,
    wake,
    newId: randomUUID,
    sha256,
  });
  const debts = createPay({ ...shared, tellOutcome });
  const work = createWork({
    tickets,
    records,
    works,
    observe,
    enter,
    send,
    giveBirth,
    commands,
    carryOut,
    control,
    evaluate,
    debts,
    integration,
    contest,
    start: createStart({ ...shared, contents, evaluate, debts }),
  });
  let startedAt: string | null = null;
  const broken = () => failures(database);
  return {
    ticketCommands: commands.ticketCommands,
    ticketSituation: createTicketSituation(shared),
    workSituation: createWorkSituation({
      ...shared,
      stopping: stopping.signal,
      failures: broken,
      startedAt: () => startedAt,
      hasRead: work.hasRead,
    }),
    steeringFailures: createSteeringFailures({ ...shared, readings, failures: broken }),
    installationChanges: {
      // Every operation reads what it needs when it runs.
      async changed() {
        loop?.wake();
        return { kind: "noted" };
      },
    },
    recordsClosure: createRecordsClosure(shared),
    slotChanges: {
      // Who tells waits for the answer with the end of an allocation in its hand: to choose is for the work loop.
      async changed() {
        contest.tell();
        loop?.wake(contestObject);
        return { kind: "noted" };
      },
    },
    candidateValidation: createCandidateValidation({ tickets, ...definition }),
    liveBindings: createLiveBindings(tickets),
    ticketReading,
    ...createRunAuthorization({ tickets, records, works }),
    ...createListening({ works, control, wake, now }),
    authorization: createAuthorization({ tickets, records }),
    recover: createRecover({ tickets, contents }),
    start() {
      startedAt = now();
      loop = startWorkLoop({ ...work, database, clock, log });
    },
    async stop() {
      stopping.abort();
      await loop?.stop();
    },
    close: () => database.close(),
  };
}
