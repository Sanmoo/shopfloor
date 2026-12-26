import { commitsSince } from "../changed-files.ts";
import type { Check } from "../check.ts";

/** The length is of characters, and not of units of the text: hence the `u`. */
const form =
  /^(?=.{1,120}$)(feat|fix|docs|refactor|perf|test|style|chore|build|ci|revert)(\([^()\s][^()]*\))?!?: \S/u;

export const commitMessages: Check = {
  name: "mensagem de commit",
  full: false,
  jobs({ mode, base, root, selection }) {
    // Without the base, nothing says which commits are of this change.
    if (mode !== "ci" || selection.everything?.reason === "base not found") return [];
    return [
      {
        name: "mensagem de commit",
        run: async () => ({
          failures: commitsSince(base, root)
            .filter(({ subject }) => !form.test(subject))
            .map(({ hash, subject }) => ({
              where: `commit ${hash}: ${subject}`,
              reason:
                "a primeira linha da mensagem tem a forma `tipo(escopo opcional): assunto`, com até 120 caracteres",
            })),
        }),
      },
    ];
  },
};
