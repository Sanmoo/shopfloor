import type { Owner } from "./types.ts";

export type PreservationDiscard = {
  /**
   * The team gave up the progress of that open episode. The call is the authorization: the caller records it before, and `act` names it.
   * `released`: the preservation does not hold the sandbox any more; repeating gives the same. Use and cessation are still due.
   * `episode-closed`: also when it closed because the progress was kept. `unknown-episode`: it does not exist, or is of another owner.
   */
  discard(request: {
    readonly owner: Owner;
    readonly episode: string;
    readonly act: string;
  }): Promise<
    | { readonly kind: "released" }
    | { readonly kind: "episode-closed" }
    | { readonly kind: "unknown-episode" }
  >;
};
