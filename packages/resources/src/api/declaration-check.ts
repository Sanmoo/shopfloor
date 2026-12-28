import type { DeclarationFile, DeclarationProblem } from "./types.ts";

export type DeclarationCheck = {
  /** Without I/O. Reports every problem. */
  check(request: {
    readonly files: readonly DeclarationFile[];
  }): Promise<
    | { readonly kind: "valid" }
    | { readonly kind: "invalid"; readonly problems: readonly DeclarationProblem[] }
  >;
};
