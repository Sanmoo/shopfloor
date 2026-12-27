import { report, type Failure } from "../failures.ts";
import { commitsSince } from "../repository.ts";

/** The length is of characters, and not of units of the text: hence the `u`. */
const form =
  /^(?=.{1,120}$)(feat|fix|docs|refactor|perf|test|style|chore|build|ci|revert)(\([^()\s][^()]*\))?!?: \S/u;

/** Of the commits after the ancestor. */
export function wrongMessages(root: string, ancestor: string): readonly Failure[] {
  return commitsSince(ancestor, root)
    .filter(({ subject }) => !form.test(subject))
    .map(({ hash, subject }) => ({
      where: `commit ${hash}: ${subject}`,
      reason:
        "a primeira linha da mensagem tem a forma `tipo(escopo opcional): assunto`, com até 120 caracteres",
    }));
}

if (import.meta.main) {
  const { TURBO_SCM_BASE: ancestor } = process.env;
  if (!ancestor) throw new Error("falta TURBO_SCM_BASE, que o test:ci define");
  report(wrongMessages(process.cwd(), ancestor));
}
