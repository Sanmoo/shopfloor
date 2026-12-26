import { codeFolders, notRepositoryCode, runTool, type Check } from "../check.ts";

/** One process for every folder: most of its time is the start, and it already uses every CPU. */
export const linter: Check = {
  name: "linter",
  jobs(context) {
    const folders = codeFolders(context);
    if (folders.length === 0) return [];
    const args = [
      "--disable-nested-config",
      "--type-aware",
      "--format=unix",
      ...notRepositoryCode.map((path) => `--ignore-pattern=${path}`),
      ...folders,
    ];
    return [{ name: "linter", run: () => runTool(context, "linter", "oxlint", args) }];
  },
};
