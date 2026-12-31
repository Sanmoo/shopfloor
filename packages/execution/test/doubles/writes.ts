/** What the doubles of one test share. After `last` writes the process falls: every call throws. */
export type Writes = {
  done: number;
  last: number;
  /** After that number of them, the database refuses the next ones, `times` times. */
  full?: { readonly after: number; times: number };
};

export const endless = (): Writes => ({ done: 0, last: Number.POSITIVE_INFINITY });

/** Every call of a double begins here. */
export function reach(writes: Writes): void {
  if (writes.done >= writes.last) throw new Error("the process fell");
}
