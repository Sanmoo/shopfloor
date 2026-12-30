import type { Fact } from "./types.ts";

export type AdvanceAuthorization = {
  /**
   * May this run go on now? Answered from what is recorded, without calling anyone. Asked before each attempt, invocation and native activity,
   * and again every 60 seconds while something is due. An answer never holds for another question.
   */
  check(request: {
    readonly unit: string;
    readonly run: string;
  }): Promise<
    | { readonly kind: "yes" }
    | { readonly kind: "no"; readonly reason: Fact }
    | { readonly kind: "inconclusive" }
  >;
};
