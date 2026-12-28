export type Act =
  | "observe"
  | "accept"
  | "finish"
  | "start"
  | "effect"
  | "notify"
  | "cease"
  | "preserve"
  | "reconcile"
  | "clean"
  | "apply-definition";
export type OperatingCondition = {
  /** Whether an act of this class may happen now. It holds from the moment it was recorded, without waiting for any notice.
   *  It is not a licence for later: ask again right before each start and each sending.
   *  `withheld`: the Installation is stopping. In 0.1 there is no other restriction. */
  check(input: {
    readonly act: Act;
  }): Promise<{ readonly kind: "allowed" } | { readonly kind: "withheld" }>;
};
