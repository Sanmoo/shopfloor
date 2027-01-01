import { born } from "../domain/work/work.ts";
import type { TicketRepository, WorkRepository } from "./ports.ts";
import { readTicket } from "./ticket.ts";

/** The Work of the unit that the ticket has open. */
export const createBirth =
  (deps: {
    readonly tickets: TicketRepository;
    readonly works: WorkRepository;
    readonly now: () => string;
  }) =>
  (id: string, unit: string): void => {
    const { open } = readTicket(deps.tickets, id);
    // A document that can be read may have lost its unit.
    if (open?.unit !== unit) throw new Error(`the ticket ${id} cannot be read`);
    deps.works.create(unit, born(id, open.cycle, open.binding.limits, deps.now()));
  };
