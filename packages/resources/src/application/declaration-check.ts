import type { DeclarationCheck } from "../api/declaration-check.ts";
import { problemsOf } from "../domain/declaration.ts";

export const declarationCheck: DeclarationCheck = {
  async check({ files }) {
    const problems = problemsOf(files);
    return problems.length === 0 ? { kind: "valid" } : { kind: "invalid", problems };
  },
};
