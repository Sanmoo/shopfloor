import { report, type Failure } from "../failures.ts";
import { ignoredFiles, repositoryFiles } from "../repository.ts";

/** Besides the configuration at the root, what makes oxfmt or oxlint skip files or change its rules. */
const toolFile =
  /(^|\/)(\.oxfmtrc\.jsonc?|oxfmt\.config\.[cm]?[jt]s|\.(prettier|eslint)ignore|\.editorconfig)$/;

/** The tools read the whole repository, and with one configuration only. */
export function unreadFiles(root: string): readonly Failure[] {
  return [
    ...ignoredFiles(root).map((where) => ({
      where,
      reason: "o Git ignora este arquivo versionado, e por isso o linter e a formatação não o leem",
    })),
    ...repositoryFiles(root)
      .filter((file) => toolFile.test(file))
      .map((where) => ({
        where,
        reason:
          "muda o que o linter ou a formatação leem: o repositório inteiro segue a mesma regra",
      })),
  ];
}

if (import.meta.main) report(unreadFiles(process.cwd()));
