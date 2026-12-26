import { mkdtempSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { productionCode, type Check, type Context, type Outcome } from "../check.ts";

/** Of the lines of a part. */
const limit = 0.03;

type Fragment = { readonly name: string; readonly start: number; readonly end: number };
type Report = {
  readonly duplicates: readonly { readonly firstFile: Fragment; readonly secondFile: Fragment }[];
  readonly statistics: { readonly total: { readonly duplicatedLines: number } };
};

export const duplication: Check = {
  name: "duplicação",
  full: true,
  jobs(context) {
    const reached = context.selection.typesAndLint.map(({ part }) => part);
    if (context.mode === "fast" || reached.length === 0) return [];
    return [
      ...reached
        .map((part) => ({ part, files: productionCode(context, part) }))
        .filter(({ files }) => files.length > 0)
        .map(({ part, files }) => ({
          name: `duplicação: src/${part}`,
          run: () => insideOnePart(context, part, files),
        })),
      { name: "duplicação entre partes", run: () => betweenParts(context, reached) },
    ];
  },
};

/** Alone, because the tool compares each copy with only one other, which could be of another part. */
async function insideOnePart(
  context: Context,
  part: string,
  files: readonly string[],
): Promise<Outcome> {
  const { duplicates, statistics } = await detect(context, files);
  // The tool does not count the files that are too small to repeat something.
  const lines = files
    .map((file) => readFileSync(join(context.root, file), "utf8").split("\n").length - 1)
    .reduce((total, count) => total + count, 0);
  const share = statistics.total.duplicatedLines / lines;
  if (share <= limit) return { failures: [] };
  const percentage = (share * 100).toFixed(1).replace(".", ",");
  const reason = `${percentage}% das linhas são repetidas, e o limite é ${limit * 100}%`;
  return {
    failures: [
      { where: `duplicação: src/${part}`, reason: [reason, ...duplicates.map(pair)].join("\n") },
    ],
  };
}

async function betweenParts(context: Context, reached: readonly string[]): Promise<Outcome> {
  const parts = new Set(context.files.map(partOf));
  const files = [...parts].flatMap((part) => productionCode(context, part));
  const { duplicates } = await detect(context, files);
  const between = duplicates.filter(({ firstFile, secondFile }) => {
    const [first, second] = [partOf(firstFile.name), partOf(secondFile.name)];
    return first !== second && (reached.includes(first) || reached.includes(second));
  });
  return { failures: [], notes: { "Duplicação entre partes": between.map(pair) } };
}

/** With paths from the root of the repository. */
async function detect({ root, programs }: Context, files: readonly string[]): Promise<Report> {
  const folder = mkdtempSync(join(programs.folder, "duplication-"));
  const { exitCode, stdout, stderr } = await programs.run(
    join(root, "node_modules/.bin/jscpd"),
    [
      "--min-tokens=50",
      "--min-lines=5",
      "--absolute",
      "--reporters=json",
      `--output=${folder}`,
      ...files,
    ],
    { cwd: root },
  );
  if (exitCode !== 0) throw new Error(`jscpd saiu com ${exitCode}: ${stdout}${stderr}`);
  const report: Report = JSON.parse(readFileSync(join(folder, "jscpd-report.json"), "utf8"));
  const fromRoot = (file: Fragment) => ({ ...file, name: relative(root, file.name) });
  return {
    ...report,
    duplicates: report.duplicates.map(({ firstFile, secondFile }) => ({
      firstFile: fromRoot(firstFile),
      secondFile: fromRoot(secondFile),
    })),
  };
}

function partOf(file: string): string {
  return /^src\/([^/]+)\//.exec(file)?.[1] ?? "";
}

function pair({ firstFile, secondFile }: Report["duplicates"][number]): string {
  const [first, second] = [firstFile, secondFile].map(
    ({ name, start, end }) => `${name}:${start}-${end}`,
  );
  return `${first} e ${second}`;
}
