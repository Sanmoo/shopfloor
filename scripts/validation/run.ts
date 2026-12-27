import { spawn } from "node:child_process";
import { once } from "node:events";
import { closeSync, existsSync, mkdtempDisposableSync, openSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FileCoverage, TestLine } from "./reporter.ts";

export type ProcessResult = {
  readonly lines: readonly TestLine[];
  /** Of the files in `src/` that some test loaded. Empty when the process died. */
  readonly coverage: readonly FileCoverage[];
  /** Null when a signal killed the process. */
  readonly exitCode: number | null;
  readonly stderr: string;
};

const entry = join(import.meta.dirname, "entry.ts");
const reporter = join(import.meta.dirname, "reporter.ts");

/** All the files in one process, by paths from `root`, which is where they run. */
export async function runTests(root: string, files: readonly string[]): Promise<ProcessResult> {
  using folder = mkdtempDisposableSync(join(tmpdir(), "tests-"));
  const [linesFile, errorsFile] = [join(folder.path, "lines"), join(folder.path, "errors")];
  // A file, and not a pipe: a process that a test left behind would keep a pipe open forever.
  const errors = openSync(errorsFile, "w");
  const child = spawn(
    process.execPath,
    [
      "--test-timeout=10000",
      "--experimental-test-coverage",
      "--test-coverage-include=src/**",
      `--test-reporter=${reporter}`,
      `--test-reporter-destination=${linesFile}`,
      entry,
      ...files,
    ],
    {
      cwd: root,
      env: {
        ...process.env,
        // With this variable, which `node --test` gives to its children, Node ignores the reporter.
        NODE_TEST_CONTEXT: undefined,
        // Forgotten in a terminal, an option such as `--test-skip-pattern` takes tests out in silence.
        NODE_OPTIONS: undefined,
      },
      stdio: ["ignore", "ignore", errors],
    },
  );
  closeSync(errors);
  const [exitCode]: (number | null)[] = await once(child, "exit");
  return {
    ...parseLines(existsSync(linesFile) ? readFileSync(linesFile, "utf8") : ""),
    exitCode: exitCode ?? null,
    stderr: readFileSync(errorsFile, "utf8"),
  };
}

/** A process that died may have left half a line at the end. */
function parseLines(text: string): Pick<ProcessResult, "lines" | "coverage"> {
  const values: readonly (TestLine | readonly FileCoverage[])[] = text
    .split("\n")
    .slice(0, -1)
    .map((line) => JSON.parse(line));
  return {
    lines: values.filter((value) => "file" in value),
    coverage: values.filter((value) => Array.isArray(value)).flat(),
  };
}
