import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, open, readFile, rm, writeFile } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import type { Mode } from "./judge.ts";
import type { TestLine } from "./reporter.ts";

/** The test files of one part, by paths from `root`, which is where they run. */
export type TestGroup = {
  readonly name: string;
  readonly root: string;
  readonly files: readonly string[];
};

export type ProcessResult = {
  /** The name of the group or, in the full mode, the file. */
  readonly name: string;
  readonly files: readonly string[];
  readonly lines: readonly TestLine[];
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
): Promise<readonly ProcessResult[]> {
  const processes =
    mode === "full"
      ? groups.flatMap(({ root, files }) =>
          files.map((file) => ({ name: file, root, files: [file] })),
        )
      : groups;
  const results: ProcessResult[] = [];
  const pending = processes.entries();
  const takeTurns = async () => {
    for (const [index, group] of pending) results[index] = await runProcess(group);
  };
  await Promise.all(Array.from({ length: availableParallelism() }, takeTurns));
  return results;
}

async function runProcess({ name, root, files }: TestGroup): Promise<ProcessResult> {
  const folder = await mkdtemp(join(tmpdir(), "validation-"));
  try {
    // Files, and not pipes: a process that a test left behind would keep a pipe open forever.
    const linesFile = join(folder, "lines");
    const errorsFile = join(folder, "errors");
    await writeFile(linesFile, "");
    await using errors = await open(errorsFile, "w");
    const child = spawn(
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
        env: { ...process.env, NODE_TEST_CONTEXT: undefined },
        stdio: ["ignore", "ignore", errors.fd],
      },
    );
    const [exitCode]: (number | null)[] = await once(child, "exit");
    return {
      name,
      files,
      lines: parseLines(await readFile(linesFile, "utf8")),
      exitCode: exitCode ?? null,
      stderr: await readFile(errorsFile, "utf8"),
    };
  } finally {
    await rm(folder, { recursive: true });
  }
}

/** A process that died may have left half a line at the end. */
function parseLines(text: string): readonly TestLine[] {
  return text
    .split("\n")
    .slice(0, -1)
    .map((line) => JSON.parse(line));
}
