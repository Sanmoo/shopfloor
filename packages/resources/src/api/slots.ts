import type { Owner, Reason } from "./types.ts";

export type Slots = {
  /**
   * One slot for one need. The caller makes `id` and keeps it before calling; it is also the identity of the allocation and never serves another need.
   * The same `id` with the same content gives the situation of now, without a second effect. Nothing is queued: after `unavailable` or `owner-ending`,
   * ask again with the same `id` while the need is valid. `owner-active`: the owner has another allocation in force; settle that one first.
   * `ended`: this `id` is over, whether it was granted or not. `conflict`: the `id` is of another owner. The last slot is granted once.
   * Never call it from inside a mutex.
   */
  request(request: {
    readonly id: string;
    readonly owner: Owner;
  }): Promise<
    | { readonly kind: "granted" | "ending" | "ended" }
    | { readonly kind: "unavailable"; readonly reason: Reason }
    | { readonly kind: "owner-active"; readonly id: string }
    | { readonly kind: "owner-ending"; readonly id: string }
    | { readonly kind: "conflict" }
  >;
  /** `unknown` does not prove that no call is on its way. */
  read(request: {
    readonly id: string;
  }): Promise<{ readonly kind: "granted" | "ending" | "ended" | "unknown" }>;
  /**
   * From this answer on, the allocation accepts no new use, and it ends alone when nothing can act any more.
   * An unknown `id` is kept as ended: a late request obtains nothing. `conflict`: the `id` is of another owner.
   */
  end(request: {
    readonly id: string;
    readonly owner: Owner;
  }): Promise<{ readonly kind: "ending" | "ended" | "conflict" }>;
};
