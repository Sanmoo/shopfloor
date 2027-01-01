import { epochStandIn } from "@factory/administration/api-test/epoch";
import { operatingConditionStandIn } from "@factory/administration/api-test/operating-condition";
import { pollingCadenceStandIn } from "@factory/administration/api-test/polling-cadence";
import { definitionBindingStandIn } from "@factory/definition/api-test/definition-binding";
import {
  definitionContentStandIn,
  sampleDefinition,
} from "@factory/definition/api-test/definition-content";
import { textOf } from "@factory/shared/clock";
import { controlledClock } from "@factory/shared/controlled-clock";
import type { Failure, Plan } from "@factory/shared/work-loop";
import { createAsk } from "../../src/application/ask.ts";
import { createAuthorization } from "../../src/application/authorization.ts";
import { createBirth } from "../../src/application/birth.ts";
import { createCarryOut } from "../../src/application/carry-out.ts";
import { createCommands } from "../../src/application/commands.ts";
import { createContest } from "../../src/application/contest.ts";
import { createControl } from "../../src/application/control.ts";
import { createEnter } from "../../src/application/enter.ts";
import { createEvaluate } from "../../src/application/evaluate.ts";
import { createIntegration } from "../../src/application/integration.ts";
import { createListening } from "../../src/application/listen.ts";
import { createObserve } from "../../src/application/observe.ts";
import { createPay } from "../../src/application/pay.ts";
import { createPrevious } from "../../src/application/previous.ts";
import { createRecordsClosure } from "../../src/application/records-closure.ts";
import { createRecover } from "../../src/application/recover.ts";
import { createRunAuthorization } from "../../src/application/run-authorization.ts";
import { createSend } from "../../src/application/send.ts";
import { createStart } from "../../src/application/start.ts";
import { createSteeringFailures } from "../../src/application/steering-failures.ts";
import { createTellOutcome } from "../../src/application/tell-outcome.ts";
import { createTicketReading } from "../../src/application/ticket-reading.ts";
import { createTicketSituation } from "../../src/application/ticket-situation.ts";
import { createWorkSituation } from "../../src/application/work-situation.ts";
import { sha256 } from "../../src/adapters/contents.ts";
import { deadlineOf } from "../../src/adapters/deadline.ts";
import { createWork } from "../../src/application/work.ts";
import type { Intention } from "../../src/domain/ticket/effect.ts";
import { owing, tryingAgain } from "../../src/domain/ticket/effects.ts";
import { type Issue, newWorld, trackerIn } from "../doubles/github.ts";
import { contentsInMemory } from "../doubles/contents.ts";
import {
  cycleInMemory,
  nothingKept,
  readingsInMemory,
  ticketsInMemory,
} from "../doubles/records.ts";
import { worksInMemory } from "../doubles/works.ts";
import { endless } from "../doubles/writes.ts";
import { keepIn, neighbors } from "../neighbors.ts";
import { openUnit } from "../open-unit.ts";

export const label = "ready-for-agent";
export const minute = 60_000;
export const at = (time: string) => `2026-12-26T${time}.000Z`;

/** A version of the Definition, with one source for each repository and its own label: `acme/a` is `a-issues`. */
export function definitionOf(digit: string, labels: Readonly<Record<string, string>>) {
  const { targets } = sampleDefinition();
  const names = Object.keys(labels).map((repository) => [repository.split("/")[1]!, repository]);
  return sampleDefinition({
    version: `acme/factory-definition@${digit.repeat(40)}`,
    targets: Object.fromEntries(
      names.map(([name, repository]) => [name!, { ...targets["shop"]!, repository: repository! }]),
    ),
    sources: Object.fromEntries(
      names.map(([name, repository]) => [
        `${name}-issues`,
        { tracker: "github", target: name!, admissionLabel: labels[repository!]! },
      ]),
    ),
  });
}

export const idOf = ({ id, repository }: Issue) => `github:${repository.number}:${id}`;

/** The use cases over the doubles, with a cadence of 60 s. */
export function installation(labels: Readonly<Record<string, string>>, start = "10:00:00") {
  const clock = controlledClock(at(start));
  const writes = endless();
  const kept = nothingKept();
  const world = newWorld();
  const tracker = trackerIn(world, clock, writes);
  const operatingCondition = operatingConditionStandIn();
  const pollingCadence = pollingCadenceStandIn();
  pollingCadence.values = { seconds: 60 };
  const definitionContent = definitionContentStandIn();
  const definitionBinding = definitionBindingStandIn();
  const epoch = epochStandIn();
  /** Each time that a command could not be decided, and why. */
  const notDecided: [command: string, why: string][] = [];
  const files = new Map<string, string>();
  const others = neighbors();
  let ids = 0;
  /** What the work loop, which is not here, says that it tries again. */
  const broken: Failure[] = [];
  /** Each time that what the other Works of a ticket left could not be read, and why. */
  const notRead: [ticket: string, why: string][] = [];
  const apply = (digit: string, wanted: Readonly<Record<string, string>>) => {
    const definition = definitionOf(digit, wanted);
    definitionContent.keep(definition);
    definitionContent.apply(definition.version);
    keepIn(others, definition);
    // It waits for who holds the applied version, and never fails.
    definitionBinding
      .apply({ version: definition.version, commit: digit.repeat(40) })
      .catch(() => {});
    return definition.version;
  };
  apply("1", labels);

  /**
   * Another process, over the same records. `isPatient`: who gives a command waits for what comes of it, as the clock goes on. Otherwise the 20
   * seconds are over at once.
   */
  function create({
    mode = "controller",
    isPatient = false,
  }: { readonly mode?: "controller" | "cli"; readonly isPatient?: boolean } = {}) {
    const startedAt = mode === "controller" ? textOf(clock.now()) : null;
    const stopping = new AbortController();
    const tickets = ticketsInMemory(kept, writes);
    const records = cycleInMemory(kept, writes);
    const readings = readingsInMemory(kept, writes);
    const works = worksInMemory(kept, writes);
    const now = () => textOf(clock.now());
    const observe = createObserve({
      tickets,
      records,
      tracker,
      operatingCondition,
      pollingCadence,
      definitionContent,
      now,
    });
    const contents = contentsInMemory(files, writes);
    const giveBirth = createBirth({ tickets, works, now });
    const newId = () => `act${(ids += 1)}`;
    const control = createControl({ tickets, records, works, operatingCondition, newId, now });
    const within = deadlineOf(clock, stopping.signal);
    const ask = createAsk(within);
    const shared = { tickets, records, works, control, operatingCondition, ...others, ask, now };
    const tellOutcome = createTellOutcome(shared);
    const debts = createPay({ ...shared, tellOutcome });
    const evaluate = createEvaluate(shared);
    const { isAtRisk } = tellOutcome;
    const send = createSend({ ...shared, tracker, isHeard: evaluate.isHeard, isAtRisk });
    const contest = createContest({ ...shared, newId });
    const start = createStart({ ...shared, contents, evaluate, debts });
    const integration = createIntegration(shared);
    const readPrevious = createPrevious({
      ...shared,
      integration,
      onFailure: (ticket, error) => void notRead.push([ticket, String(error)]),
    });
    const enter = createEnter({
      ...shared,
      readPrevious,
      tracker,
      contents,
      definitionContent,
      definitionBinding,
    });
    const commands = createCommands({
      ...shared,
      mode,
      giveBirth,
      wake: evaluate.tell,
      epoch,
      within: isPatient ? within : (_seconds, work) => work(AbortSignal.abort()),
      pause: (signal) => clock.sleep(200, signal),
      onFailure: (_ticket, command, error) => void notDecided.push([command, String(error)]),
    });
    const carryOut = createCarryOut({
      ...shared,
      contents,
      evaluate,
      integration,
      epoch,
      wake: evaluate.tell,
      newId,
      sha256,
    });
    const work = createWork({
      commands,
      carryOut,
      tickets,
      records,
      works,
      observe,
      enter,
      send,
      giveBirth,
      control,
      evaluate,
      debts,
      integration,
      contest,
      start,
    });
    const planOf = (object: string): Plan => work.plan(object, clock.now());
    /** One look at the objects that begin so. */
    async function doAll(kind: string, isMeant = (_name: string) => true) {
      const done: string[][] = [];
      for (const object of work.objects().filter((one) => one.startsWith(kind)))
        for (const operation of planOf(object).due.filter(({ name }) => isMeant(name))) {
          await operation.run(stopping.signal);
          done.push([object, operation.name, operation.mark]);
        }
      return done;
    }
    return {
      stopping,
      ticketSituation: createTicketSituation(shared),
      workSituation: createWorkSituation({
        ...shared,
        stopping: stopping.signal,
        failures: () => broken,
        startedAt: () => startedAt,
        hasRead: work.hasRead,
      }),
      steeringFailures: createSteeringFailures({ ...shared, readings, failures: () => broken }),
      recordsClosure: createRecordsClosure(shared),
      recover: createRecover({ tickets, contents }),
      ticketReading: createTicketReading({
        tickets,
        records,
        readings,
        contents,
        tracker,
        operatingCondition,
        within,
      }),
      /** What the loop does in one look at the entry: one after the other, as long as somebody may enter. Answers with who was evaluated. */
      enter: async () => {
        const done: string[] = [];
        for (;;) {
          const [operation] = planOf("entry/github").due;
          if (operation === undefined) return done;
          done.push(operation.name.slice("enter ".length));
          if (await operation.run(stopping.signal)) return done;
          const isStillDue = planOf("entry/github").due.some(
            ({ name, mark }) => name === operation.name && mark === operation.mark,
          );
          // The loop calls it a defect.
          if (isStillDue) throw new Error(`${operation.name} ended, and is still due`);
        }
      },
      giveBirth,
      controlNow: control.run,
      ...commands.ticketCommands,
      tell: evaluate.tell,
      /** What the loop does in one look at the pull requests for the end of a Work. Answers with what it did. */
      readPullRequests: () => doAll("integration/"),
      ...createListening({ works, control, wake: evaluate.tell, now }),
      checkAgain: control.checkAgain,
      plan: planOf,
      objects: work.objects,
      pay: debts.pay,
      nextTo: debts.next,
      /** What is still to go out, in the order in which the loop finds it. */
      owed: () =>
        work
          .objects()
          .filter((object) => object.startsWith("work-debts/"))
          .flatMap((object) => planOf(object).due.map(({ mark }) => [object, mark])),
      /** What the loop does in one look at the debts of the Works. Answers with what it did. */
      settle: () => doAll("work-debts/"),
      authorization: createAuthorization({ tickets, records }),
      ...createRunAuthorization({ tickets, records, works }),
      /** When the next cycle starts, if it is not now. */
      next: () => planOf("github-cycle").next?.toString({ fractionalSecondDigits: 3 }),
      /** Who the loop may evaluate now. */
      entries: () => planOf("entry/github").due.map(({ name }) => name.slice("enter ".length)),
      /** When the next evaluation of an entry is, if none is due now. */
      nextEntry: () => planOf("entry/github").next?.toString({ fractionalSecondDigits: 3 }),
      /** What the loop does in one look at the cycle: nothing, if it is not the time. */
      look: async () => {
        for (const operation of planOf("github-cycle").due) await operation.run(stopping.signal);
      },
      /** What the loop does in one look at the tickets. Answers with what it did. */
      follow: () => doAll("ticket/"),
      /** What the loop does in one look at the Works: the ones to be born, and then all of them. Answers with what it did. */
      control: async () => [
        ...(await doAll("ticket-debts/")),
        ...(await doAll("work/", (name) => name !== "evaluate")),
      ],
      /** What the loop does in one look to evaluate the Works. Answers with the units of the ones that were. */
      evaluate: async () =>
        (await doAll("work/", (name) => name === "evaluate")).map(([object]) => object),
      slotMayBeFree: contest.tell,
      /** What the loop does in one look at the queue: nothing, if nobody has to choose. */
      contest: () => doAll("contest"),
      /** What the loop does in one look at the runs on their way to Execution. */
      start: () => doAll("start/"),
      tryAgain: (id: string) =>
        tickets.update(id, (ticket) => tryingAgain(ticket, textOf(clock.now()))),
      /** What a decision of the Factory owes to the ticket. */
      owe: (id: string, ...intentions: readonly Intention[]) =>
        tickets.update(id, (ticket, draw) => owing(ticket, intentions, { draw, now: now() })),
      /** What the loop does in one look at the effects, one after the other. Answers for how long each one waits. */
      send: async () => {
        const waits: (number | null)[] = [];
        for (const object of work.objects().filter((one) => one.startsWith("ticket-effects/")))
          for (const operation of planOf(object).due)
            waits.push((await operation.run(stopping.signal))?.waitSeconds ?? null);
        return waits;
      },
    };
  }

  /** A ticket with an open unit, for who does not care how it entered. */
  const admit = (issue: Issue, wanted = label) => {
    const id = idOf(issue);
    const ticket = kept.tickets.get(id)!;
    const open = openUnit(`unit of ${issue.number}`, { label: wanted });
    kept.tickets.set(id, { ...ticket, open, followed: ticket.observations });
    return id;
  };

  return {
    clock,
    writes,
    kept,
    world,
    tracker,
    operatingCondition,
    pollingCadence,
    definitionContent,
    definitionBinding,
    epoch,
    notDecided,
    broken,
    files,
    notRead,
    ...others,
    apply,
    create,
    admit,
    ticketOf: (issue: Issue) => kept.tickets.get(idOf(issue)),
  };
}
