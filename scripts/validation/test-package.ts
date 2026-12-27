import { basename, dirname } from "node:path";
import { judgeCoverage } from "./coverage.ts";
import { report } from "./failures.ts";
import { judge } from "./judge.ts";
import { repositoryFiles } from "./repository.ts";
import { runTests } from "./run.ts";

// Every test of the package where it is called and, of a part, whether they cover it. The assembly
// has no coverage: the scenarios prove it.
const root = process.cwd();
const isCovered = basename(dirname(root)) === "packages" && basename(root) !== "assembly";
const files = repositoryFiles(root);
const tests = files.filter((file) => file.endsWith(".test.ts"));

const result = tests.length > 0 ? await runTests(root, tests) : null;
report([
  ...(result ? judge(result, tests) : []),
  ...(isCovered ? judgeCoverage(root, files, result?.coverage ?? []) : []),
]);
