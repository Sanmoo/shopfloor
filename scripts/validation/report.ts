import { availableParallelism } from "node:os";
import {
  noteSections,
  testFiles,
  toolingFolders,
  type Context,
  type NoteSection,
} from "./check.ts";
import { measuresCoverage } from "./checks/coverage.ts";
import { lacksBase } from "./checks/commit-messages.ts";
import { features, mainFeatures } from "./checks/scenarios.ts";
import { assemblyReachedBy, filesOutsideParts, isOnlyForFull, type ChangeClass } from "./select.ts";
import { everythingReasons, type Validation } from "./validate.ts";

const commands = { fast: "test:fast", ci: "test:ci", full: "test:full" };
const classNames: Readonly<Record<ChangeClass, string>> = {
  internal: "interna",
  contract: "contrato",
  "cross-cutting": "transversal",
};
const caches = { warm: "quente", cold: "frio" };

/** The failures come last, because that is where who reads a long log looks. */
export function formatReport(validation: Validation): string {
  const { context, results, failures } = validation;
  const notes = (section: NoteSection) =>
    results.flatMap(({ outcome }) => outcome.notes?.[section] ?? []);
  const sections: readonly Section[] = [
    ["Partes alcançadas", reachedParts(context)],
    ["Verificações", ranChecks(validation)],
    ["Cenários principais", mainScenarios(validation)],
    ...noteSections
      .filter((section) => section !== "Avisos")
      .map((section): Section => [section, notes(section)]),
    ["Integral", leftForFull(context)],
    ["Tempo", times(validation)],
    ["Avisos", [...warnings(validation), ...notes("Avisos")]],
    ["Falhas", failures.map(({ where, reason }) => `**${where}**: ${indented(reason)}`)],
  ];
  return [
    `# ${commands[context.mode]}: ${verdict(validation)}`,
    ...header(context),
    ...formatSections(sections),
  ].join("\n\n");
}

type Section = readonly [title: string, lines: readonly string[]];

/** Without the empty ones. */
export function formatSections(sections: readonly Section[]): readonly string[] {
  return sections
    .filter(([, lines]) => lines.length > 0)
    .map(([title, lines]) => `## ${title}\n\n${lines.map((line) => `- ${line}`).join("\n")}`);
}

function verdict({ failures, milliseconds, limits }: Validation): string {
  if (milliseconds > limits.ceiling) return "incompleta";
  return failures.length > 0 ? "reprovada" : "verde";
}

function header({ mode, base, selection }: Context): readonly string[] {
  const { everything, class: changeClass } = selection;
  const lines = [];
  if (mode !== "full") {
    const reached = changeClass && `${classNames[changeClass.name]}${by(changeClass.file)}`;
    lines.push(`Base: ${base}`, `Classe: ${reached ?? "sem classe"}`);
  }
  if (everything) {
    const reason =
      everything.reason === "file"
        ? `${everything.file} mudou`
        : everythingReasons[everything.reason];
    lines.push(`Rodou tudo: ${reason}`);
  }
  if (mode === "fast") lines.push("Serve para trabalhar, e não para entregar");
  return [lines.map((line) => `- ${line}`).join("\n")];
}

function reachedParts(context: Context): readonly string[] {
  const { typesAndLint, tests } = context.selection;
  const parts = typesAndLint
    .filter(({ part }) => part !== "assembly")
    .map(({ part, file }) => {
      const runsTests = tests.some((reached) => reached.part === part);
      const coverage = measuresCoverage(context, part) ? ", com cobertura" : "";
      const ran = runsTests
        ? `${ownTests(context, `src/${part}`)}${coverage}`
        : "só tipos e linter";
      return `${part}${by(file)}: ${ran}`;
    });
  const tooling = toolingFolders(context).map(
    (folder) => `${folder}/: tipos, linter e ${ownTests(context, folder)}`,
  );
  return [...parts, ...assembly(context), ...tooling];
}

function ownTests(context: Context, folder: string): string {
  return testFiles(context, folder).length > 0 ? "todos os testes" : "sem testes";
}

function assembly(context: Context): readonly string[] {
  if (!context.files.some((file) => file.startsWith("src/assembly/"))) return [];
  const { typesAndLint, assemblyTests } = context.selection;
  const { suite, files } = assemblyTests;
  const checked = typesAndLint.some(({ part }) => part === "assembly");
  if (!checked && suite === "none" && files.length === 0) return [];
  const hasTests = testFiles(context, "src/assembly").length > 0 || features(context).length > 0;
  const suites = {
    none: [],
    main: ["cenários principais"],
    all: [hasTests ? "todos os testes" : "sem testes"],
  };
  const ran = [...suites[suite], ...files].join(", ") || "só tipos e linter";
  return [`assembly${by(assemblyReachedBy(context.selection))}: ${ran}`];
}

function ranChecks({ results }: Validation): readonly string[] {
  const names = results.map(({ check }) => check);
  return [...new Set(names)]
    .toSorted()
    .map((name) => `${name}: ${names.filter((other) => other === name).length}`);
}

function mainScenarios({ context, results }: Validation): readonly string[] {
  if (features(context).length === 0) return ["ainda não há nenhum `.feature` no repositório"];
  const ran = results.flatMap(({ outcome }) => outcome.mainScenarios ?? []);
  if (mainFeatures(context).length === 0) {
    return ["ainda não há nenhum: nenhum `.feature` tem a marca `@principal`"];
  }
  if (ran.length === 0) return ["nenhum rodou"];
  const sum = ran.reduce((total, { milliseconds }) => total + milliseconds, 0);
  return [...ran.map(({ name, file }) => `${name} (${file})`), `soma do tempo: ${seconds(sum)}`];
}

function leftForFull({ mode, files, selection }: Context): readonly string[] {
  if (mode === "full") return [];
  const { checks, assemblyTests } = selection;
  const left = files.filter(
    (file) =>
      isOnlyForFull(file) &&
      file.endsWith(".test.ts") &&
      !checks.full.some((part) => file.startsWith(`src/${part}/`)) &&
      !assemblyTests.files.includes(file),
  );
  return [`só na integral: ${left.join(", ") || "nada"}`];
}

function times(validation: Validation): readonly string[] {
  const { context, results, milliseconds, limits, cache } = validation;
  const noTarget = context.mode === "fast" ? "mais rápido que o test:ci" : "nenhuma";
  const costs = results
    .toSorted((a, b) => b.milliseconds - a.milliseconds)
    .slice(0, 5)
    .map((result) => `${result.job} (${seconds(result.milliseconds)})`);
  return [
    `tempo: ${seconds(milliseconds)}`,
    `meta a quente: ${limits.target === null ? noTarget : seconds(limits.target)}`,
    `teto: ${seconds(limits.ceiling)}`,
    `cache: ${caches[cache]}`,
    `CPUs: ${availableParallelism()}`,
    `maiores custos: ${costs.join("; ")}`,
  ];
}

function warnings({ context, milliseconds, limits, cache }: Validation): readonly string[] {
  const { target } = limits;
  const lines = [];
  if (cache === "warm" && target !== null && milliseconds > target) {
    lines.push(`acima da meta: ${seconds(milliseconds)}, e a meta é ${seconds(target)}`);
  }
  if (lacksBase(context)) {
    lines.push(
      `as mensagens de commit não foram conferidas: ${everythingReasons["base not found"]}`,
    );
  }
  if (context.mode === "fast") {
    const outside = filesOutsideParts(context.selection);
    if (outside.length > 0) {
      const others = outside.length > 1 ? ` e mais ${outside.length - 1}` : "";
      lines.push(`só a formatação rodou para ${outside[0]}${others}: use o test:ci`);
    }
  }
  return lines;
}

function by(file: string | null): string {
  return file === null ? "" : `, por ${file}`;
}

export function seconds(milliseconds: number): string {
  return `${(milliseconds / 1000).toFixed(1).replace(".", ",")} s`;
}

/** Inside its item of the list, whatever the text has. */
export function indented(text: string): string {
  return text.replaceAll("\n", "\n  ");
}
