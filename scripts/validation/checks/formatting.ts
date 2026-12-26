import { ignoredFiles } from "../changed-files.ts";
import { runTool, type Check, type Context } from "../check.ts";
import type { Failure } from "../judge.ts";

export const formatting: Check = {
  name: "formatação",
  full: true,
  jobs: (context) => [
    {
      name: "formatação",
      async run() {
        const { failures } = await runTool(context, "formatação", "oxfmt", ["--check", "."]);
        return { failures: [...unreadFiles(context), ...failures] };
      },
    },
  ],
};

/** Besides the configuration at the root, what makes oxfmt or oxlint skip files or change its rules. */
const toolFile =
  /(^|\/)(\.oxfmtrc\.jsonc?|oxfmt\.config\.[cm]?[jt]s|\.(prettier|eslint)ignore|\.editorconfig)$/;

/** The tools read the whole repository, and with one configuration only. */
function unreadFiles({ root, files }: Context): readonly Failure[] {
  return [
    ...ignoredFiles(root).map((where) => ({
      where,
      reason: "o Git ignora este arquivo versionado, e por isso o linter e a formatação não o leem",
    })),
    ...files
      .filter((file) => toolFile.test(file))
      .map((where) => ({
        where,
        reason:
          "muda o que o linter ou a formatação leem: o repositório inteiro segue a mesma regra",
      })),
  ];
}
