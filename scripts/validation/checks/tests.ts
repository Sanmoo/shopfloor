import { testFiles, toolingFolders, type Check, type Context, type Outcome } from "../check.ts";
import { acceptedSkip, judge } from "../judge.ts";
import { runTests, type ProcessResult, type TestGroup } from "../run.ts";

/** The two files that go through every path of a table. Above two seconds, they deserve attention. */
const watchedFiles = [
  "src/execution/test/application/engine.test.ts",
  "src/steering/test/application/journeys.test.ts",
];

export const tests: Check = {
  name: "testes",
  jobs: (context) =>
    groups(context).map((group) => ({
      name: `testes: ${group.name}`,
      async run() {
        const results = await runTests([group], "ci", context.programs);
        return { failures: judge(results, group.files, "ci"), notes: notesOf(results) };
      },
    })),
};

/** The longest first, so that none is left alone at the end. */
function groups(context: Context): readonly TestGroup[] {
  const { assemblyTests, checks, tests: parts } = context.selection;
  const whole = [
    ...(checks.tooling ? toolingFolders(context) : []),
    ...(assemblyTests.suite === "all" ? ["src/assembly"] : []),
    ...parts.map(({ part }) => `src/${part}`),
  ].map((name) => ({ name, files: testFiles(context, name) }));
  const alone = {
    name: "src/assembly",
    files: assemblyTests.files.filter((file) => file.endsWith(".test.ts")),
  };
  return [...whole, alone]
    .filter(({ files }) => files.length > 0)
    .map((group) => ({ ...group, root: context.root }));
}

export function notesOf(results: readonly ProcessResult[]): NonNullable<Outcome["notes"]> {
  const skips = results
    .flatMap(({ lines }) => lines)
    .flatMap((line) => {
      const skip = acceptedSkip(line);
      return skip ? [{ ...skip, where: `${line.file} > ${line.name}` }] : [];
    });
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
