import type { Ticket } from "../domain/ticket/ticket.ts";
import type { TicketRepository } from "./ports.ts";

/** Throws if nobody can read it: the work loop tells, and only this ticket waits. */
export function readTicket(tickets: TicketRepository, id: string): Ticket {
  const ticket = tickets.find(id);
  if (ticket === undefined || ticket === "damaged")
    throw new Error(`the ticket ${id} cannot be read`);
  return ticket;
}
