import type { Receiver } from "../domain/work/debts.ts";

/** The objects of the work loop that are one for each ticket or Work: each one is followed by its identity. */
export const ofTicket = "ticket/";
export const ofTicketDebts = "ticket-debts/";
export const ofEffects = "ticket-effects/";
export const ofWork = "work/";
export const ofWorkDebts = "work-debts/";
/** One for each receiver too: what fails with one does not hold the others. */
export const debtsTo = (unit: string, receiver: Receiver): string =>
  `${ofWorkDebts}${unit}/${receiver}`;
