import { existsSync } from "node:fs";
import { mkdtemp, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Mode } from "./judge.ts";
import { onePerCpu } from "./pool.ts";
import type { Programs } from "./programs.ts";
import type { FileTime, TestLine } from "./reporter.ts";

/** The test files of one part, by paths from `root`, which is where they run. */
export type TestGroup = {
  readonly name: string;
  readonly root: string;
  readonly files: readonly string[];
  /** Where V8 writes what the processes ran. Without it, nothing is measured. */
  readonly coverageFolder?: string;
};

export type ProcessResult = {
  /** The name of the group or, in the full mode, the file. */
  readonly name: string;
  readonly files: readonly string[];
  readonly lines: readonly TestLine[];
  /** How long each file that ended took. */
  readonly times: readonly FileTime[];
  /** Null when a signal killed the process. */
  readonly exitCode: number | null;
  readonly stderr: string;
};

const entry = join(import.meta.dirname, "entry.ts");
const reporter = join(import.meta.dirname, "reporter.ts");

/** One process per group or, in the full mode, per file. At most one per CPU at a time. */
export async function runTests(
  groups: readonly TestGroup[],
  mode: Mode,
  programs: Programs,
): Promise<readonly ProcessResult[]> {
  const processes: readonly TestGroup[] = mode === "full" ? groups.flatMap(onePerFile) : groups;
  return onePerCpu(processes, (group) => runProcess(group, programs));
}

export function onePerFile({ root, files }: TestGroup): readonly TestGroup[] {
  return files.map((file) => ({ name: file, root, files: [file] }));
}

async function runProcess(
  { name, root, files, coverageFolder }: TestGroup,
  programs: Programs,
): Promise<ProcessResult> {
  const linesFile = join(await mkdtemp(join(programs.folder, "tests-")), "lines");
  const { exitCode, stderr } = await programs.run(
    process.execPath,
    [
      "--test-timeout=10000",
      `--test-reporter=${reporter}`,
      `--test-reporter-destination=${linesFile}`,
      entry,
      ...files,
    ],
    {
      cwd: root,
      // With this variable, which `node --test` gives to its children, Node ignores the reporter.
      env: {
        ...process.env,
        NODE_TEST_CONTEXT: undefined,
        ...(coverageFolder && { NODE_V8_COVERAGE: coverageFolder }),
      },
      ignoreStdout: true,
    },
  );
  const written = existsSync(linesFile) ? parseLines(await readFile(linesFile, "utf8")) : [];
  return {
    name,
    files,
    lines: written.filter((line) => "result" in line),
    times: written.filter((line) => "milliseconds" in line),
    exitCode,
    stderr,
  };
}

/** A process that died may have left half a line at the end. */
function parseLines(text: string): readonly (TestLine | FileTime)[] {
  return text
    .split("\n")
    .slice(0, -1)
    .map((line) => JSON.parse(line));
}
