import { readingOf } from "../domain/cycle.ts";
import type { Authorization } from "../domain/ticket/observation.ts";
import { authorizationFor, type OpenUnit, type Ticket } from "../domain/ticket/ticket.ts";
import type { Notice } from "../domain/work/due.ts";
import type { Standing, Work } from "../domain/work/work.ts";
import type { CycleRecords, TicketRepository } from "./ports.ts";

/** Whether the ticket authorizes the unit that it has open, with what is recorded now. */
export function authorizationIn(
  records: CycleRecords,
  id: string,
  ticket: Ticket,
  open: OpenUnit,
): Authorization {
  if (open.withdrawal !== null) return { state: "withdrawn", fact: open.withdrawal };
  const reading = readingOf(id, ticket, records.cycle(), records.source(ticket.source));
  return authorizationFor(open, reading);
}

/** What the ticket says now of a Work that did not end, and what it tells the team of it. null: nobody can read it, or it lost the unit. */
export function standingOf(
  { tickets, records }: { readonly tickets: TicketRepository; readonly records: CycleRecords },
  unit: string,
  { ticket: id }: Work,
): (Standing & { readonly notices: readonly Notice[] }) | null {
  const ticket = tickets.find(id);
  if (ticket === undefined || ticket === "damaged" || ticket.open?.unit !== unit) return null;
  const { state, fact } = authorizationIn(records, id, ticket, ticket.open);
  const { delivered, notices } = ticket;
  return {
    withdrawal: state === "withdrawn" ? fact : null,
    deliveredElsewhere: delivered && {
      code: "delivered-elsewhere",
      text: `o PR de w${delivered.cycle} foi integrado, e o Ticket conta como entregue`,
    },
    isKnown: state !== "inconclusive",
    notices: notices.open.map(({ number, about }) => ({ number, code: about.facts.code })),
  };
}
