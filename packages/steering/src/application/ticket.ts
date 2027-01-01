import type { Binding, Ticket } from "../domain/ticket/ticket.ts";
import type { TicketRepository } from "./ports.ts";

/** Throws if nobody can read it: the work loop tells, and only this ticket waits. */
export function readTicket(tickets: TicketRepository, id: string): Ticket {
  const ticket = tickets.find(id);
  if (ticket === undefined || ticket === "damaged")
    throw new Error(`the ticket ${id} cannot be read`);
  return ticket;
}

/** What Engineering is asked for, the same in every try. */
export const registrationOf = (
  unit: string,
  { definition, target, ticketSlug, footer }: Binding,
) => ({ unit, definition, target, ticketSlug, footer });
