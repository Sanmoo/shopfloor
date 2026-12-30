/** What the doubles of one test share. After `last` writes the process falls: every call throws. `ofTickets`: how many were of a ticket. */
export type Writes = { done: number; last: number; ofTickets: number; ofSources: number };

export const endless = (): Writes => ({
  done: 0,
  last: Number.POSITIVE_INFINITY,
  ofTickets: 0,
  ofSources: 0,
});

/** Every call of a double begins here. */
export function reach(writes: Writes): void {
  if (writes.done >= writes.last) throw new Error("the process fell");
}
