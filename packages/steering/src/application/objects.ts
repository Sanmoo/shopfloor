import type { Receiver } from "../domain/work/debts.ts";

/** The objects of the work loop that are one for each ticket or Work: each one is followed by its identity. */
export const ofTicket = "ticket/";
export const ofTicketDebts = "ticket-debts/";
/** One for each command that others have to carry out: one that fails does not hold the others. */
export const ofCommand = "command/";
export const ofEffects = "ticket-effects/";
export const ofWork = "work/";
/** One for each ticket: a reading brings the pull requests of all its Works. */
export const ofIntegration = "integration/";
/** One for each run that is on its way to Execution. */
export const ofStart = "start/";
/** One in the whole Installation: two Works never ask for a slot at the same time. */
export const contestObject = "contest";
export const ofWorkDebts = "work-debts/";
/** One for each receiver too: what fails with one does not hold the others. */
export const debtsTo = (unit: string, receiver: Receiver): string =>
  `${ofWorkDebts}${unit}/${receiver}`;
