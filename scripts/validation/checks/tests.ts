import { join } from "node:path";
import {
  noteSections,
  testFiles,
  toolingFolders,
  type Check,
  type Context,
  type Outcome,
} from "../check.ts";
import { acceptedSkip, judge } from "../judge.ts";
import { onePerFile, runTests, type Mode, type ProcessResult, type TestGroup } from "../run.ts";
import { isOnlyForFull } from "../select.ts";
import { judgeCoverage, measuresCoverage } from "./coverage.ts";

/** The two files that go through every path of a table. Above two seconds, they deserve attention. */
const watchedFiles = [
  "src/execution/test/application/engine.test.ts",
  "src/steering/test/application/journeys.test.ts",
];

export const tests: Check = {
  name: "testes",
  full: true,
  jobs: (context) =>
    groups(context).map((group) => ({
      name: `testes: ${group.name}`,
      run: () => runGroup(context, group),
    })),
};

/** Only the tests of a part measure coverage. */
type Group = TestGroup & { readonly measuredPart?: string };

export async function runGroup(
  context: Context,
  { measuredPart, ...group }: Group,
): Promise<Outcome> {
  const { programs } = context;
  const mode = context.mode === "full" ? "full" : "ci";
  if (!measuredPart) return judged(await runTests([group], mode, programs), group, mode);
  const coverageFolder = join(programs.folder, `coverage-${measuredPart}`);
  const results = await runTests([{ ...group, coverageFolder }], mode, programs);
  const missing = acceptedSkips(results).filter(({ kind }) => kind === "missing");
  return addUp(
    judged(results, group, mode),
    judgeCoverage(
      context,
      measuredPart,
      coverageFolder,
      missing.map(({ detail }) => detail),
    ),
  );
}

function judged(results: readonly ProcessResult[], { files }: TestGroup, mode: Mode): Outcome {
  return { failures: judge(results, files, mode), notes: notesOf(results), judgedFiles: files };
}

function addUp(one: Outcome, other: Outcome): Outcome {
  const notes = noteSections.map((section) => [
    section,
    [one, other].flatMap((outcome) => outcome.notes?.[section] ?? []),
  ]);
  return {
    ...one,
    failures: [...one.failures, ...other.failures],
    notes: Object.fromEntries(notes),
  };
}

/** The longest first, so that none is left alone at the end. */
function groups(context: Context): readonly Group[] {
  const { mode, root, selection } = context;
  const { assemblyTests, checks } = selection;
  // In the full validation, the parts run their tests in isolation, which is another check.
  const parts = mode === "full" ? [] : selection.tests;
  const tooling = (checks.tooling ? toolingFolders(context) : []).map((name) => ({
    name,
    files: testFiles(context, name),
  }));
  const assembly = {
    name: "src/assembly",
    files: [
      ...(assemblyTests.suite === "all" ? testFiles(context, "src/assembly") : []),
      ...assemblyTests.files.filter((file) => file.endsWith(".test.ts")),
    ],
  };
  const chosen = [...tooling, assembly, ...parts.flatMap(({ part }) => partGroups(context, part))]
    .filter(({ files }) => files.length > 0)
    .map((group) => ({ ...group, root }));
  return mode === "full" ? chosen.flatMap(onePerFile) : chosen;
}

/** What `test/full/` runs is not coverage, and what a process ran has no owner: it takes another one. */
function partGroups(context: Context, part: string): readonly Omit<Group, "root">[] {
  const name = `src/${part}`;
  const files = testFiles(context, name);
  return [
    {
      name,
      files: files.filter((file) => !isOnlyForFull(file)),
      ...(measuresCoverage(context, part) && { measuredPart: part }),
    },
    { name: `${name}/test/full`, files: files.filter(isOnlyForFull) },
  ];
}

function acceptedSkips(results: readonly ProcessResult[]) {
  return results
    .flatMap(({ lines }) => lines)
    .flatMap((line) => {
      const skip = acceptedSkip(line);
      return skip ? [{ ...skip, where: `${line.file} > ${line.name}` }] : [];
    });
}

export function notesOf(results: readonly ProcessResult[]): NonNullable<Outcome["notes"]> {
  const skips = acceptedSkips(results);
  return {
    Dispensados: skips
      .filter(({ kind }) => kind === "contract")
      .map(({ where, detail }) => `${where}: ${detail}`),
    "Não rodou": skips
      .filter(({ kind }) => kind === "missing")
      .map(({ where, detail }) => `${where}: não rodou: falta ${detail}`),
    Avisos: results
      .flatMap(({ times }) => times)
      .filter(({ file, milliseconds }) => watchedFiles.includes(file) && milliseconds > 2000)
      .map(({ file }) => `${file} passou de 2 s`),
  };
}
