import type {
  DeclarationFile,
  DeclarationProblem,
  ImagePreparation,
  Owner,
  Reason,
  Refusal,
} from "./types.ts";

export type Images = {
  /**
   * Asked before every sandbox. While `wait`, the preparation goes on alone, as long as the allocation is in force; repeat with the same content.
   * `ready` comes from a reading of the provider made for this call. `refused` lasts until a call names that preparation in `supersedes`;
   * naming one that is not the current one has no effect. `failed`: a step failed for a reason that is not in the files; said once per failure,
   * to the owner whose allocation it used. The next call tries again. `slot-unusable`: that allocation will never give a sandbox; dismiss it and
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
    | { readonly kind: "refused"; readonly image: ImagePreparation; readonly refusal: Refusal }
    | { readonly kind: "invalid"; readonly problems: readonly DeclarationProblem[] }
    | { readonly kind: "failed"; readonly reason: Reason }
    | { readonly kind: "slot-unusable" }
  >;
};
