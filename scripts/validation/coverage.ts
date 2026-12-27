import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";
import type { Failure } from "./failures.ts";
import type { FileCoverage } from "./reporter.ts";

/** Neither the contracts, which are only types, nor the mechanisms that only tests use. */
const notCovered = /^src\/(api|contract-cases|controlled-clock|provider-double)\//;

/** Everything in `src/` runs in some test. `files` are all the ones of the part; `measured`, what its tests loaded. */
export function judgeCoverage(
  root: string,
  files: readonly string[],
  measured: readonly FileCoverage[],
): readonly Failure[] {
  return files
    .filter((file) => /^src\/.*\.ts$/.test(file) && !notCovered.test(file))
    .flatMap((file) => {
      const found = measured.find(({ path }) => path === join(root, file));
      // Node says nothing of a file that no test loads.
      if (!found)
        return hasCode(root, file) ? { where: file, reason: "nenhum teste o carrega" } : [];
      if (found.uncovered.length === 0) return [];
      return { where: file, reason: `sem cobertura nas linhas ${found.uncovered.join(", ")}` };
    });
}

/** Without the types and the comments, something is left. */
function hasCode(root: string, file: string): boolean {
  const text = stripTypeScriptTypes(readFileSync(join(root, file), "utf8"));
  return text.replaceAll(/\/\/.*|\/\*[^]*?\*\/|[\s;]/g, "") !== "";
}
