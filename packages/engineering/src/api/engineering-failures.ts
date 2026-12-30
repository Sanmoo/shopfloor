export type EngineeringFailures = {
  /** `failures`: the operations of the work loop that broke. `unreadable`: the damaged records; `what`: «a Mudança», «a Publicação», «o PR» or «o comentário»; `id`: the unit. */
  list(): Promise<{
    readonly kind: "read";
    readonly failures: readonly Failure[];
    readonly unreadable: readonly { readonly what: string; readonly id: string }[];
  }>;
};
export type Failure = {
  readonly object: string;
  readonly operation: string;
  readonly times: number;
  readonly firstAt: string;
  readonly nextAt: string;
  readonly message: string;
  readonly exhausted: boolean;
};
