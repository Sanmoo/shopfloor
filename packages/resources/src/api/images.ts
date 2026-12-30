import type {
  DeclarationFile,
  DeclarationProblem,
  ImagePreparation,
  Owner,
  Reason,
} from "./types.ts";

export type Images = {
  /**
   * Asked before every sandbox. While `wait`, the preparation goes on alone, as long as the allocation is in force; repeat with the same content.
   * `ready` comes from a reading of the provider made for this call. `slot-unusable`: that allocation will never give a sandbox; dismiss it and
   * tell the need again.
   */
  obtain(request: {
    readonly owner: Owner;
    readonly slot: string;
    readonly files: readonly DeclarationFile[];
    readonly supersedes: ImagePreparation | null;
  }): Promise<
    | { readonly kind: "ready"; readonly image: ImagePreparation }
    | { readonly kind: "wait"; readonly reason: Reason }
    | { readonly kind: "invalid"; readonly problems: readonly DeclarationProblem[] }
    | { readonly kind: "slot-unusable" }
  >;
};
