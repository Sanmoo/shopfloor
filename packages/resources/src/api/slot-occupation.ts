import type { Owner, Reason } from "./types.ts";

export type SlotOccupation = {
  /** `limit` may be smaller than `taken`, after the team reduced it. A damaged sandbox still holds its slot. */
  read(): Promise<{
    readonly kind: "read";
    readonly total: { readonly limit: number; readonly taken: number };
    readonly slots: readonly {
      readonly owner: Owner;
      readonly provider: string;
      readonly state: "granted" | "ending";
      /** Since when it is in that state. */
      readonly since: string;
      /** What its sandboxes still miss. */
      readonly waiting: readonly Reason[];
    }[];
  }>;
};
