import type { CycleRecords, TicketRepository } from "../../src/application/ports.ts";
import { type Cycle, noCycle } from "../../src/domain/cycle.ts";
import type { Source } from "../../src/domain/source.ts";
import { nextEffectAt } from "../../src/domain/ticket/effects.ts";
import { isObserved, owesFollow, type Ticket } from "../../src/domain/ticket/ticket.ts";
import { reach, type Writes } from "./writes.ts";

/** What a small database would have. `damaged`: the tickets whose document cannot be read. */
export type Kept = {
  readonly tickets: Map<string, Ticket>;
  readonly damaged: Set<string>;
  /** How many identities were drawn. */
  drawn: number;
  cycle: Cycle;
  sources: readonly Source[];
};

export const nothingKept = (): Kept => ({
  tickets: new Map(),
  damaged: new Set(),
  drawn: 0,
  cycle: noCycle,
  sources: [],
});

export function ticketsInMemory(kept: Kept, writes: Writes): TicketRepository {
  const { tickets, damaged } = kept;
  const save = (id: string, ticket: Ticket) => {
    tickets.set(id, ticket);
    writes.done += 1;
    writes.ofTickets += 1;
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
    update(id, decide) {
      reach(writes);
      const ticket = tickets.get(id);
      if (ticket === undefined || damaged.has(id)) throw new Error(`${id} cannot be read`);
      save(
        id,
        decide(ticket, () => `marker${String((kept.drawn += 1)).padStart(6, "0")}`),
      );
    },
    observed() {
      reach(writes);
      return [...tickets]
        .filter(([id, ticket]) => isObserved(ticket) && !damaged.has(id))
        .map(([id, ticket]) => ({ id, ticket }));
    },
    owing() {
      reach(writes);
      return [...tickets]
        .filter(([, ticket]) => owesFollow(ticket))
        .map(([id, { observations }]) => ({ id, observations }));
    },
    withEffects() {
      reach(writes);
      return [...tickets].filter(([, ticket]) => nextEffectAt(ticket) !== null).map(([id]) => id);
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
  };
}
