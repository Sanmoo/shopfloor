import type { Item } from "./types.ts";

export type RecordsClosure = {
  /** Whether the records of this module have nothing active nor owed. Asked with the Controller stopped. Local, and changes nothing.
   *  `unpublished`: the units that ended with commits kept here and never published. */
  check(): Promise<
    | { readonly kind: "nothing-pending"; readonly unpublished: readonly string[] }
    | { readonly kind: "pending"; readonly items: readonly Item[] }
    | { readonly kind: "inconclusive"; readonly reason: string }
  >;
};
