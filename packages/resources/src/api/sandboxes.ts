import type { ImagePreparation, Owner, Reason } from "./types.ts";

export type Sandboxes = {
  /**
   * The sandbox of the owner, under an allocation in force. The caller makes `id`, one per sandbox to ask for, and repeats it until an answer other than `wait`.
   * `image-changed`: ask for the image again, and repeat this with another `id`. `slot-unusable`: that allocation will never give a sandbox; dismiss it and tell the need again.
   * `failed`: transient failure, a creation without answer that was found and ended, or that sandbox is gone. `rejected`: the provider says the request itself is wrong. `conflict`: the `id` is of another request.
   * To give up a request that never answered `ready`, end the allocation: nothing else is due.
   */
  request(request: {
    readonly id: string;
    readonly owner: Owner;
    readonly slot: string;
    readonly image: ImagePreparation;
  }): Promise<
    | { readonly kind: "ready"; readonly resource: string }
    | { readonly kind: "wait"; readonly reason: Reason }
    | { readonly kind: "image-changed" }
    | { readonly kind: "slot-unusable" }
    | { readonly kind: "failed"; readonly reason: Reason }
    | { readonly kind: "rejected"; readonly reason: Reason }
    | { readonly kind: "conflict" }
  >;
  /** Nothing more will be sent, and the accepted results are already in the Installation. Something may still run there: then only the end of the sandbox stops it. */
  releaseUse(request: { readonly resource: string }): Promise<{ readonly kind: "released" }>;
};
