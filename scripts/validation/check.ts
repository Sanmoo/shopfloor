import { join } from "node:path";
import type { Failure } from "./judge.ts";
import type { Programs } from "./programs.ts";
import type { Selection } from "./select.ts";

/** What each check receives to decide its jobs. */
export type Context = {
  readonly mode: "fast" | "ci" | "full";
  readonly base: string;
  readonly root: string;
  /** Every file of the working tree that Git does not ignore, by paths from `root`. */
  readonly files: readonly string[];
  /** In the quick cycle, already narrowed to the parts with a changed file. */
  readonly selection: Selection;
  readonly programs: Programs;
};

/** The sections that a check may write in the report, in the order of the report. */
export const noteSections = [
  "Dispensados", // What a contract or a comment lets pass
  "Não rodou", // What the machine could not run
  "Duplicação entre partes",
  "Avisos", // What deserves attention and does not fail
] as const;
export type NoteSection = (typeof noteSections)[number];

export type MainScenario = {
  readonly file: string;
  readonly name: string;
  readonly milliseconds: number;
};

export type Outcome = {
  /** Empty: approved. */
  readonly failures: readonly Failure[];
  readonly notes?: Partial<Readonly<Record<NoteSection, readonly string[]>>>;
  readonly mainScenarios?: readonly MainScenario[];
  /** The `*.test.ts` and `*.feature` that it answers for. The full validation fails when nobody answers for one. */
  readonly judgedFiles?: readonly string[];
};

/** The unit that takes one CPU. When it throws, it fails. */
export type Job = {
  /** The report uses it for the costs and for what was left incomplete. */
  readonly name: string;
  /** A file that the job leaves for the next run. Without it, the run is cold. */
  readonly cache?: string;
  run(): Promise<Outcome>;
};

export type Check = {
  readonly name: string;
  /** Whether the full validation runs it. There, `selection` has everything. */
  readonly full: boolean;
  /** What this change asks of the check. Empty: it does not run, and the report does not name it. */
  jobs(context: Context): readonly Job[];
};

/** Code of mistakes on purpose, or that is only input for a test: the checks of the repository skip it. */
export const notRepositoryCode = ["scripts/validation/example", "test/architecture/violations"];

export function isRepositoryCode(file: string): boolean {
  return !notRepositoryCode.some((path) => file.startsWith(`${path}/`));
}

/** The folders with code outside `src/`. They only count when everything runs. */
export function toolingFolders({ files, selection }: Context): readonly string[] {
  if (!selection.everything) return [];
  return ["scripts", "acceptance", "test/architecture"].filter((folder) =>
    files.some((file) => file.startsWith(`${folder}/`) && isRepositoryCode(file)),
  );
}

/** The folders whose types and linter run. */
export function codeFolders(context: Context): readonly string[] {
  const parts = context.selection.typesAndLint.map(({ part }) => `src/${part}`);
  return [...parts, ...toolingFolders(context)];
}

/** The `*.test.ts` that run when a folder runs all of its own. */
export function testFiles({ files, selection }: Context, folder: string): readonly string[] {
  const runsFull = selection.checks.full.some((part) => folder === `src/${part}`);
  return files.filter(
    (file) =>
      file.startsWith(`${folder}/`) &&
      file.endsWith(".test.ts") &&
      isRepositoryCode(file) &&
      (runsFull || !file.startsWith(`${folder}/test/full/`)),
  );
}

/** The code of a part, without what only tests use. */
export function productionCode({ files }: Context, part: string): readonly string[] {
  return files.filter(
    (file) =>
      file.startsWith(`src/${part}/`) &&
      /\.(ts|go)$/.test(file) &&
      !file.endsWith("_test.go") &&
      !/^src\/(shared\/)?[^/]+\/(test|api-test)\//.test(file),
  );
}

/** Runs a tool of `node_modules` that says everything in its text, and "yes" with an exit code of zero. */
export async function runTool(
  { root, programs }: Context,
  name: string,
  tool: string,
  args: readonly string[],
): Promise<Outcome> {
  const command = join(root, "node_modules/.bin", tool);
  const { exitCode, stdout, stderr } = await programs.run(command, args, { cwd: root });
  if (exitCode === 0) return { failures: [] };
  return {
    failures: [{ where: name, reason: `${stdout}${stderr}`.trim() || `saiu com ${exitCode}` }],
  };
}
