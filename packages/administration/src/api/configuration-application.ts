import type { Change, Command, NotApplied, Problem } from "./types.ts";

export type NotAccepted =
  | { readonly kind: "nothing-to-apply" }
  | {
      readonly kind: "refused";
      readonly problems: readonly Problem[];
      readonly changes: readonly Change[];
    }
  /** Nobody created the file yet. */
  | { readonly kind: "missing"; readonly reason: string }
  | { readonly kind: "unreadable"; readonly reason: string };
export type ConfigurationApplication = {
  /** Records nothing. It does not promise the answer of a later `apply`. */
  check(): Promise<
    { readonly kind: "acceptable"; readonly changes: readonly Change[] } | NotAccepted
  >;
  /** `applied`: the values already hold in every read. Any other answer: nothing changed.
   *  Only `missing` and `unreadable` are not kept: the same command tries again. */
  apply(request: { readonly command: Command }): Promise<
    | {
        readonly kind: "applied";
        readonly revision: number;
        readonly changes: readonly Change[];
      }
    | NotAccepted
    | NotApplied
  >;
};
