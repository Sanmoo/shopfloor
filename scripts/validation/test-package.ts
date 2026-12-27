import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname } from "node:path";
import { judgeCoverage } from "./coverage.ts";
import { report, type Failure } from "./failures.ts";
import { contractReason, judge } from "./judge.ts";
import { repositoryFiles } from "./repository.ts";
import { runTests } from "./run.ts";
import { isMain, judgeFeatures } from "./scenarios.ts";

export type Outcome = {
  /** Empty: approved. */
  readonly failures: readonly Failure[];
  /** What a contract or a comment lets pass, or that there was nothing to run. */
  readonly notes: readonly string[];
};

/** Every test of the package in this folder. Of a part, also what they cover. */
export async function testPackage(root: string): Promise<Outcome> {
  const files = repositoryFiles(root);
  const tests = files.filter((file) => file.endsWith(".test.ts"));
  const features = files.filter((file) => file.endsWith(".feature"));
  const failures = await judgeFeatures(root, features, files);
  const measured = hasCoverage(root);
  if (tests.length === 0) {
    const lacks = measured ? judgeCoverage(root, files, null).failures : [];
    return {
      failures: [...failures, ...lacks],
      notes: features.length === 0 ? ["sem testes"] : [],
    };
  }
  using coverageFolder = mkdtempDisposableSync(`${tmpdir()}/coverage-`);
  const result = await runTests(root, tests, measured ? coverageFolder.path : undefined);
  const coverage = measured
    ? judgeCoverage(root, files, coverageFolder.path)
    : { failures: [], notes: [] };
  const excused = result.lines.flatMap((line) => {
    const reason = contractReason(line);
    return reason === null ? [] : [`${line.file} > ${line.name}: ${reason}`];
  });
  return {
    failures: [...failures, ...judge(result, tests), ...coverage.failures],
    notes: [...excused, ...coverage.notes],
  };
}

/** Only the parts have it, and not the assembly, which the scenarios prove. */
function hasCoverage(root: string): boolean {
  return basename(dirname(root)) === "packages" && basename(root) !== "assembly";
}

/** The scenarios that show each flow from one end to the other. */
export async function testMainScenarios(root: string): Promise<Outcome> {
  const files = repositoryFiles(root);
  const main = files.filter((file) => file.endsWith(".feature") && isMain(root, file));
  const notes = main.length === 0 ? ["ainda não há nenhum cenário principal"] : [];
  return { failures: await judgeFeatures(root, main, files), notes };
}

if (import.meta.main) {
  const test = process.argv[2] === "--main" ? testMainScenarios : testPackage;
  const { failures, notes } = await test(process.cwd());
  for (const note of notes) console.log(note);
  report(failures);
}
