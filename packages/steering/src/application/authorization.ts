import type { Authorization } from "../domain/ticket/observation.ts";
import type { CycleRecords, TicketRepository } from "./ports.ts";
import { authorizationIn } from "./standing.ts";

/** Whether the ticket authorizes the unit that it has open, with what is recorded now. */
export const createAuthorization =
  ({ tickets, records }: { readonly tickets: TicketRepository; readonly records: CycleRecords }) =>
  (id: string): Authorization => {
    const ticket = tickets.find(id);
    if (ticket === undefined || ticket === "damaged" || ticket.open === null)
      throw new Error(`no open unit can be read in the ticket ${id}`);
    return authorizationIn(records, id, ticket, ticket.open);
  };
