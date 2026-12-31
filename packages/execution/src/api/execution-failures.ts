export type ExecutionFailures = {
  /** What does not go on because of the Factory. `failures`: the ones of the loop. The other lists are worked out now. */
  list(): Promise<{
    readonly kind: "read";
    readonly failures: readonly {
      readonly object: string;
      readonly operation: string;
      readonly times: number;
      readonly firstAt: string;
      readonly nextAt: string;
      readonly message: string;
      readonly exhausted: boolean;
    }[];
    /** Asked to stop more than 10 minutes ago, and not proven. `text`: what is missing and what to do. */
    readonly unconfirmed: readonly {
      readonly invocation: string;
      readonly unit: string;
      readonly since: string;
      readonly text: string;
    }[];
    readonly unreadable: readonly { readonly run: string; readonly unit: string }[];
  }>;
};
