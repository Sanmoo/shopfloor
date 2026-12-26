import { codeFolders, notRepositoryCode, runTool, type Check } from "../check.ts";

/** Without them, the configuration at the root would not be the only one, nor whole. */
export const linterOptions = ["--disable-nested-config", "--type-aware"];

/** One process for every folder: most of its time is the start, and it already uses every CPU. */
export const linter: Check = {
  name: "linter",
  full: true,
  jobs(context) {
    const folders = codeFolders(context);
    if (folders.length === 0) return [];
    const args = [
      ...linterOptions,
      "--format=unix",
      ...notRepositoryCode.map((path) => `--ignore-pattern=${path}`),
      ...folders,
    ];
    return [{ name: "linter", run: () => runTool(context, "linter", "oxlint", args) }];
  },
};
