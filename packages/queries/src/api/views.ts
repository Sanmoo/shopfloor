import type { Listed, Shown } from "./types.ts";

/** One function for each view. Nothing is kept, nothing is decided, and two parts of a view may be of different instants. */
export type Views = {
  status(): Promise<Listed>;
  problems(): Promise<Listed>;
  /** `source`: the name in the Definition; null for all. One that does not exist gives an empty list. */
  tickets(request: { readonly source: string | null }): Promise<Listed>;
  /** `ticket`: the reference or the URL. */
  ticket(request: { readonly ticket: string }): Promise<Shown>;
  images(): Promise<Listed>;
  definition(): Promise<Listed>;
  /** `limit`: from 1 to 1000. */
  definitionHistory(request: { readonly limit: number }): Promise<Listed>;
  configuration(): Promise<Listed>;
  configurationHistory(): Promise<Listed>;
  quota(): Promise<Listed>;
};
