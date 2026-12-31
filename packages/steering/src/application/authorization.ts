import { readingOf } from "../domain/cycle.ts";
import { sourceOf } from "../domain/source.ts";
import type { Authorization } from "../domain/ticket/observation.ts";
import { authorizationFor } from "../domain/ticket/ticket.ts";
import type { CycleRecords, TicketRepository } from "./ports.ts";

/** Whether the ticket authorizes the unit that it has open, with what is recorded now. */
export const createAuthorization =
  ({ tickets, records }: { readonly tickets: TicketRepository; readonly records: CycleRecords }) =>
  (id: string): Authorization => {
    const ticket = tickets.find(id);
    if (ticket === undefined || ticket === "damaged" || ticket.open === null)
      throw new Error(`no open unit can be read in the ticket ${id}`);
    const { withdrawal } = ticket.open;
    if (withdrawal !== null) return { state: "withdrawn", fact: withdrawal };
    const source = sourceOf(records.sources(), ticket.source);
    return authorizationFor(ticket.open, readingOf(id, ticket, records.cycle(), source));
  };
