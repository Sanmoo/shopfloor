import { operatingConditionStandIn } from "@factory/administration/api-test/operating-condition";
import { pollingCadenceStandIn } from "@factory/administration/api-test/polling-cadence";
import {
  definitionContentStandIn,
  sampleDefinition,
} from "@factory/definition/api-test/definition-content";
import { textOf } from "@factory/shared/clock";
import { controlledClock } from "@factory/shared/controlled-clock";
import type { Plan } from "@factory/shared/work-loop";
import { createAuthorization } from "../../src/application/authorization.ts";
import { createObserve } from "../../src/application/observe.ts";
import { createSend, createTryAgain } from "../../src/application/send.ts";
import { createWork } from "../../src/application/work.ts";
import type { Intention } from "../../src/domain/ticket/effect.ts";
import { owing } from "../../src/domain/ticket/effects.ts";
import type { Ticket } from "../../src/domain/ticket/ticket.ts";
import { type Issue, newWorld, trackerIn } from "../doubles/github.ts";
import { cycleInMemory, nothingKept, ticketsInMemory } from "../doubles/records.ts";
import { endless } from "../doubles/writes.ts";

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
  const apply = (digit: string, wanted: Readonly<Record<string, string>>) => {
    const definition = definitionOf(digit, wanted);
    definitionContent.keep(definition);
    definitionContent.apply(definition.version);
    return definition.version;
  };
  apply("1", labels);

  /** Another process, over the same records. */
  function create() {
    const stopping = new AbortController();
    const tickets = ticketsInMemory(kept, writes);
    const records = cycleInMemory(kept, writes);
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
    const send = createSend({ tickets, tracker, operatingCondition, now });
    const work = createWork({ tickets, records, observe, send });
    const planOf = (object: string): Plan => work.plan(object, clock.now());
    return {
      stopping,
      authorization: createAuthorization({ tickets, records }),
      /** When the next cycle starts, if it is not now. */
      next: () => planOf("github-cycle").next?.toString({ fractionalSecondDigits: 3 }),
      /** What the loop does in one look at the cycle: nothing, if it is not the time. */
      look: async () => {
        for (const operation of planOf("github-cycle").due) await operation.run(stopping.signal);
      },
      /** What the loop does in one look at the tickets. Answers with what it did. */
      follow: async () => {
        const done: string[][] = [];
        for (const object of work.objects().filter((one) => one.startsWith("ticket/")))
          for (const operation of planOf(object).due) {
            await operation.run(stopping.signal);
            done.push([object, operation.name, operation.mark]);
          }
        return done;
      },
      tryAgain: createTryAgain({ tickets, now }),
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

  /** The unit that an entry would open: nobody opens one yet. */
  const admit = (issue: Issue, wanted = label) => {
    const id = idOf(issue);
    const ticket = kept.tickets.get(id)!;
    const binding = { definition: `acme/factory-definition@${"1".repeat(40)}`, label: wanted };
    const open: Ticket["open"] = { unit: `unit of ${issue.number}`, binding, withdrawal: null };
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
    apply,
    create,
    admit,
    ticketOf: (issue: Issue) => kept.tickets.get(idOf(issue)),
  };
}
