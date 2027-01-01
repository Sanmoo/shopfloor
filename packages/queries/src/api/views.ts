import type { Listed, Shown } from "./types.ts";

/** One function for each view. Nothing is kept, nothing is decided, and two parts of a view may be of different instants. */
export type Views = {
  status(): Promise<Listed>;
  problems(): Promise<Listed>;
  /** `source`: the name in the Definition; null for all. One that does not exist gives an empty list. */
  tickets(request: { readonly source: string | null }): Promise<Listed>;
  /** `ticket`: the reference or the URL. */
  ticket(request: { readonly ticket: string }): Promise<Shown>;
  /** The active ones, in the order of the queue, or the ended ones, the last one first. `limit`: of the ended ones, at most that many, from 1 to
   *  1000. The active ones are always all there. */
  works(request: { readonly ended: boolean; readonly limit: number }): Promise<Listed>;
  /** `unit`: the identity. `unknown`: only if Steering says so. Without Steering, the other parts are still there. */
  work(request: { readonly unit: string }): Promise<Shown>;
  /** What the agents did in each run of its process, the last one at the end. `unknown`: none began, or there is no such Work. */
  workHistory(request: { readonly unit: string }): Promise<Shown>;
  images(): Promise<Listed>;
  definition(): Promise<Listed>;
  /** `limit`: from 1 to 1000. */
  definitionHistory(request: { readonly limit: number }): Promise<Listed>;
  configuration(): Promise<Listed>;
  configurationHistory(): Promise<Listed>;
  quota(): Promise<Listed>;
};
