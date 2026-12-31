import type { Request } from "./ticket/ticket.ts";

/** What a unit read of the tracker, besides its own ticket. */
export type Readings = {
  /** By the number of each item in the source. The first reading of an item is the one of the whole unit, and never changes. */
  readonly items: Readonly<Record<string, Request>>;
  /** How many questions the tracker got, by occurrence. Also the ones that failed. */
  readonly questions: Readonly<Record<string, number>>;
};

/** What a call hears, always the same: a page that begins at `offset`, or why there is none. */
export type Outcome =
  | { readonly digest: string; readonly offset: number }
  | { readonly problem: string };

/** By occurrence. */
export const mostQuestions = 100;
export const noReadings: Readings = { items: {}, questions: {} };

/** One more question, before it leaves. `readings` itself when the occurrence may not ask any more. */
export function asked(readings: Readings, occurrence: string): Readings {
  const { [occurrence]: count = 0 } = readings.questions;
  if (count >= mostQuestions) return readings;
  return { ...readings, questions: { ...readings.questions, [occurrence]: count + 1 } };
}

/** If somebody kept one meanwhile, that one stays. */
export const kept = (readings: Readings, item: number, reading: Request): Readings => ({
  ...readings,
  items: { [item]: reading, ...readings.items },
});
