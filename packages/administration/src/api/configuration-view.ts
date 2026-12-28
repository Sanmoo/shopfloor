import type { Change } from "./types.ts";

export type ConfigurationItem = {
  readonly path: string;
  readonly value: string;
  readonly isDefault: boolean;
};
/** The file of the team against what holds. */
export type Declared =
  | { readonly state: "applied" }
  | { readonly state: "not-applied"; readonly changes: readonly Change[] }
  | { readonly state: "unreadable"; readonly reason: string };
export type ConfigurationView = {
  /** `revision` null and `items` empty: no Configuration in force. */
  view(): Promise<{
    readonly kind: "read";
    readonly revision: {
      readonly number: number;
      readonly at: string;
      readonly author: string;
    } | null;
    readonly items: readonly ConfigurationItem[];
    readonly declared: Declared;
  }>;
  /** From the newest to the oldest. `changes`: from the previous one. */
  revisions(): Promise<{
    readonly kind: "read";
    readonly revisions: readonly {
      readonly number: number;
      readonly at: string;
      readonly author: string;
      readonly changes: readonly Change[];
    }[];
  }>;
};
