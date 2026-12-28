import type { Item } from "./types.ts";

export type SafeStop = {
  /** Whether the part of this module in the stop is done. Asked every 2 s, only after `changed` was answered for this stop.
   *  `confirmed`: nothing of its own can still act, and what had to be kept is kept. Local, and changes nothing. */
  check(): Promise<
    | { readonly kind: "confirmed" }
    | { readonly kind: "pending"; readonly items: readonly Item[] }
    | { readonly kind: "inconclusive"; readonly reason: string }
  >;
};
