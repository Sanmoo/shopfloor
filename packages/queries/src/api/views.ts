import type { Listed } from "./types.ts";

/** One function for each view. Nothing is kept, nothing is decided, and two parts of a view may be of different instants. */
export type Views = {
  status(): Promise<Listed>;
  configuration(): Promise<Listed>;
  configurationHistory(): Promise<Listed>;
  quota(): Promise<Listed>;
};
