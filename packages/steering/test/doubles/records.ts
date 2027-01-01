import type { DefinitionVersion } from "@factory/definition/api/types";
import type {
  CycleRecords,
  ReadingCall,
  ReadingRepository,
  Receipt,
  TicketRepository,
} from "../../src/application/ports.ts";
import type { Given, Reply } from "../../src/domain/commands/given.ts";
import { type Cycle, noCycle } from "../../src/domain/cycle.ts";
import { noReadings, type Outcome, type Readings } from "../../src/domain/readings.ts";
import { type Source, sourceOf } from "../../src/domain/source.ts";
import { carrying, undecided, withoutOver } from "../../src/domain/ticket/commands.ts";
import { nextEffectAt } from "../../src/domain/ticket/effects.ts";
import { isObserved, owesFollow, type Ticket } from "../../src/domain/ticket/ticket.ts";
import type { Work } from "../../src/domain/work/work.ts";
import { reach, type Writes } from "./writes.ts";

/** What a small database would have. `damaged`: the tickets whose document cannot be read, the units whose readings cannot, and the Works, as `work/<unit>`. */
export type Kept = {
  readonly tickets: Map<string, Ticket>;
  readonly damaged: Set<string>;
  /** How many identities were drawn. */
  drawn: number;
  /** The units that were opened. */
  readonly units: string[];
  /** What `obey` answered to each command, and the command itself. */
  readonly receipts: Map<string, { readonly what: string; readonly answer: { kind: string } }>;
  /** What came of each command that is over. */
  readonly replies: Map<string, Reply>;
  /** The same commands, by the ticket. */
  readonly over: { readonly ticket: string; readonly command: Given }[];
  /** By the unit. */
  readonly works: Map<string, Work>;
  cycle: Cycle;
  sources: readonly Source[];
  /** By the unit. */
  readonly readings: Map<string, Readings>;
  /** By the unit and the call. */
  readonly calls: Map<string, ReadingCall & { readonly outcome: Outcome }>;
};

export const nothingKept = (): Kept => ({
  tickets: new Map(),
  damaged: new Set(),
  drawn: 0,
  units: [],
  receipts: new Map(),
  replies: new Map(),
  over: [],
  works: new Map(),
  cycle: noCycle,
  sources: [],
  readings: new Map(),
  calls: new Map(),
});

export function ticketsInMemory(kept: Kept, writes: Writes): TicketRepository {
  const { tickets, damaged } = kept;
  const save = (id: string, ticket: Ticket) => {
    tickets.set(id, ticket);
    writes.done += 1;
    writes.ofTickets += 1;
  };
  const draw = () => `marker${String((kept.drawn += 1)).padStart(6, "0")}`;
  function change(id: string, decide: (current: Ticket) => Ticket) {
    reach(writes);
    const ticket = tickets.get(id);
    if (ticket === undefined || damaged.has(id)) throw new Error(`${id} cannot be read`);
    const { ticket: next, over } = withoutOver(decide(ticket));
    for (const command of over) {
      if (kept.replies.has(command.id)) throw new Error(`${command.id} was over already`);
      kept.replies.set(command.id, command.answer);
      kept.over.push({ ticket: id, command });
    }
    save(id, next);
  }
  const listed = (isMeant: (ticket: Ticket) => boolean) => {
    reach(writes);
    return [...tickets]
      .filter(([, ticket]) => isMeant(ticket))
      .map(([id, ticket]) => ({
        id,
        reference: ticket.page.reference.toLowerCase(),
        source: ticket.source,
        ticket: damaged.has(id) ? ("damaged" as const) : ticket,
      }));
  };
  return {
    find(id) {
      reach(writes);
      return damaged.has(id) ? "damaged" : tickets.get(id);
    },
    create(id, ticket) {
      reach(writes);
      if (tickets.has(id)) throw new Error(`${id} already exists`);
      save(id, ticket);
    },
    named(reference) {
      reach(writes);
      return [...tickets].find(
        ([, { page }]) => page.reference.toLowerCase() === reference.toLowerCase(),
      )?.[0];
    },
    update: (id, decide) => change(id, (ticket) => decide(ticket, draw)),
    obey<A extends { kind: string }>(
      id: string,
      { id: command, act, input }: Receipt,
      decide: (current: Ticket) => { aggregate: Ticket; answer: A },
    ) {
      reach(writes);
      const what = JSON.stringify([act, input]);
      const known = kept.receipts.get(command);
      if (known) return known.what === what ? (known.answer as A) : ({ kind: "conflict" } as const);
      const { aggregate, answer } = decide(tickets.get(id)!);
      change(id, () => aggregate);
      kept.receipts.set(command, { what, answer });
      return answer;
    },
    hasObeyed(command) {
      reach(writes);
      return kept.receipts.has(command);
    },
    replyTo(command) {
      reach(writes);
      return kept.replies.get(command);
    },
    lastCommands(id, open, count) {
      reach(writes);
      const over = kept.over.flatMap(({ ticket, command }) => (ticket === id ? command : []));
      const order = [...kept.receipts.keys()];
      return [...over, ...open]
        .toSorted((one, other) => order.indexOf(one.id) - order.indexOf(other.id))
        .slice(-count);
    },
    listed: () => listed(isObserved),
    all: () => listed(() => true),
    admit(id, decide) {
      change(id, (ticket) => {
        const sequence = kept.units.length + 1;
        const unit = `${String(sequence).padStart(8, "0")}-0000-4000-8000-000000000000`;
        kept.units.push(unit);
        return decide(ticket, { unit, sequence, draw });
      });
    },
    bindings() {
      reach(writes);
      return kept.units.length;
    },
    openUnits() {
      reach(writes);
      return [...tickets].flatMap(([id, { open, page }]) =>
        open === null
          ? []
          : {
              use: `${page.reference.toLowerCase()} (w${open.cycle})`,
              definition: open.binding.definition as DefinitionVersion,
              binding: damaged.has(id) ? null : open.binding,
            },
      );
    },
    withUnit(unit) {
      reach(writes);
      return [...tickets].find(([id, { open }]) => open?.unit === unit && !damaged.has(id))?.[1];
    },
    knowsUnit(unit) {
      reach(writes);
      return kept.units.includes(unit);
    },
    mentioned() {
      reach(writes);
      if (damaged.size > 0) return null;
      const read = [...kept.readings.values()].flatMap(({ items }) => Object.values(items));
      const requests = [...tickets.values()].flatMap(({ open }) => open?.request ?? []);
      const ofWorks = [...kept.works.values()].map(({ request }) => request);
      return new Set([...[...read, ...requests].map(({ digest }) => digest), ...ofWorks]);
    },
    observed() {
      reach(writes);
      return [...tickets]
        .filter(([id, ticket]) => isObserved(ticket) && !damaged.has(id))
        .toSorted(([one], [other]) => (one < other ? -1 : 1))
        .map(([id, ticket]) => ({ id, ticket }));
    },
    observedSources() {
      reach(writes);
      return new Set([...tickets.values()].filter(isObserved).map(({ source }) => source));
    },
    owing() {
      reach(writes);
      return [...tickets]
        .filter(([, ticket]) => owesFollow(ticket) || undecided(ticket).length > 0)
        .map(([id]) => id);
    },
    carrying() {
      reach(writes);
      return [...tickets].flatMap(([id, ticket]) =>
        damaged.has(id) ? [] : carrying(ticket).map((command) => ({ ticket: id, command })),
      );
    },
    withEffects() {
      reach(writes);
      return [...tickets].filter(([, ticket]) => nextEffectAt(ticket) !== null).map(([id]) => id);
    },
  };
}

export function readingsInMemory(kept: Kept, writes: Writes): ReadingRepository {
  const { readings, calls, damaged } = kept;
  const keyOf = (unit: string, call: string) => JSON.stringify([unit, call]);
  return {
    find(unit) {
      reach(writes);
      return damaged.has(unit) ? "damaged" : (readings.get(unit) ?? noReadings);
    },
    update(unit, decide) {
      reach(writes);
      if (damaged.has(unit)) throw new Error(`${unit} cannot be read`);
      const next = decide(readings.get(unit) ?? noReadings);
      readings.set(unit, next);
      writes.done += 1;
      return next;
    },
    outcomeOf(unit, call) {
      reach(writes);
      return calls.get(keyOf(unit, call))?.outcome;
    },
    answered(call, outcome) {
      reach(writes);
      const key = keyOf(call.unit, call.call);
      if (calls.has(key) || damaged.has(call.unit)) throw new Error(`${key} cannot be kept`);
      calls.set(key, { ...call, outcome });
      writes.done += 1;
    },
  };
}

export function cycleInMemory(kept: Kept, writes: Writes): CycleRecords {
  return {
    cycle() {
      reach(writes);
      return kept.cycle;
    },
    saveCycle(cycle, sources) {
      reach(writes);
      kept.cycle = cycle;
      writes.done += 1;
      if (sources === undefined) return;
      kept.sources = sources;
      writes.ofSources += 1;
    },
    sources() {
      reach(writes);
      return kept.sources;
    },
    source(repository) {
      reach(writes);
      return sourceOf(kept.sources, repository);
    },
  };
}
