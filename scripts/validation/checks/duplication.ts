import { mkdtempDisposableSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { report, type Failure } from "../failures.ts";
import { onePerCpu } from "../pool.ts";
import { repositoryFiles } from "../repository.ts";
import { runProgram } from "../run-program.ts";

/** Of the lines of a part. */
const limit = 0.03;

type Fragment = { readonly name: string; readonly start: number; readonly end: number };
type Report = {
  readonly duplicates: readonly { readonly firstFile: Fragment; readonly secondFile: Fragment }[];
  readonly statistics: { readonly total: { readonly duplicatedLines: number } };
};

type Outcome = {
  /** The parts with too much of it. */
  readonly failures: readonly Failure[];
  /** Between two parts, which may be alike: it only informs. */
  readonly notes: readonly string[];
};

/** What repeats in the code that goes in the Release. */
export async function repeatedCode(root: string): Promise<Outcome> {
  const code = repositoryFiles(root).filter(
    (file) => /^packages\/[^/]+\/src\/.*\.(ts|go)$/.test(file) && !file.endsWith("_test.go"),
  );
  if (code.length === 0) return { failures: [], notes: [] };
  const { duplicates } = await detect(root, code);
  const between = duplicates.filter(
    ({ firstFile, secondFile }) => partOf(firstFile.name) !== partOf(secondFile.name),
  );
  // Alone, because the tool compares each copy with only one other, which could be of another part.
  const parts = Object.values(Object.groupBy(code, partOf));
  const failures = await onePerCpu(parts, (files = []) => insideOnePart(root, files));
  return { failures: failures.flat(), notes: between.map(pair) };
}

async function insideOnePart(root: string, files: readonly string[]): Promise<readonly Failure[]> {
  const { duplicates, statistics } = await detect(root, files);
  // The tool does not count the files that are too small to repeat something.
  const lines = files
    .map((file) => readFileSync(join(root, file), "utf8").split("\n").length - 1)
    .reduce((total, count) => total + count, 0);
  const share = statistics.total.duplicatedLines / lines;
  if (share <= limit) return [];
  const percentage = (share * 100).toFixed(1).replace(".", ",");
  const reason = `${percentage}% das linhas são repetidas, e o limite é ${limit * 100}%`;
  const where = `packages/${partOf(files[0] ?? "")}`;
  return [{ where, reason: [reason, ...duplicates.map(pair)].join("\n") }];
}

/** With paths from the root of the repository. */
async function detect(root: string, files: readonly string[]): Promise<Report> {
  using folder = mkdtempDisposableSync(join(tmpdir(), "duplication-"));
  const { exitCode, stdout, stderr } = await runProgram(
    join(root, "node_modules/.bin/jscpd"),
    [
      "--min-tokens=50",
      "--min-lines=5",
      "--absolute",
      "--reporters=json",
      `--output=${folder.path}`,
      ...files,
    ],
    { cwd: root },
  );
  if (exitCode !== 0) throw new Error(`jscpd saiu com ${exitCode}: ${stdout}${stderr}`);
  const written: Report = JSON.parse(readFileSync(join(folder.path, "jscpd-report.json"), "utf8"));
  const fromRoot = (file: Fragment) => ({ ...file, name: relative(root, file.name) });
  return {
    ...written,
    duplicates: written.duplicates.map(({ firstFile, secondFile }) => ({
      firstFile: fromRoot(firstFile),
      secondFile: fromRoot(secondFile),
    })),
  };
}

function partOf(file: string): string {
  return file.split("/")[1] ?? "";
}

function pair({ firstFile, secondFile }: Report["duplicates"][number]): string {
  const [first, second] = [firstFile, secondFile].map(
    ({ name, start, end }) => `${name}:${start}-${end}`,
  );
  return `${first} e ${second}`;
}

if (import.meta.main) {
  const { failures, notes } = await repeatedCode(process.cwd());
  for (const note of notes) console.log(`entre partes: ${note}`);
  report(failures);
}
