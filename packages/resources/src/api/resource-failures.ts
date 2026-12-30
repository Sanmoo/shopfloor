export type ResourceFailures = {
  /** `failures`: the operations of the work loop that broke. */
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
    /** Records that cannot be read. `what`: «a Sandbox», «a Imagem» or «a Concessão». */
    readonly unreadable: readonly { readonly what: string; readonly id: string }[];
  }>;
};
