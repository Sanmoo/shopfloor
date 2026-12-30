import type { Listed } from "./types.ts";

/** One function for each view. Nothing is kept, nothing is decided, and two parts of a view may be of different instants. */
export type Views = {
  status(): Promise<Listed>;
  problems(): Promise<Listed>;
  images(): Promise<Listed>;
  definition(): Promise<Listed>;
  /** `limit`: from 1 to 1000. */
  definitionHistory(request: { readonly limit: number }): Promise<Listed>;
  configuration(): Promise<Listed>;
  configurationHistory(): Promise<Listed>;
  quota(): Promise<Listed>;
};
