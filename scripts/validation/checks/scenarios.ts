import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Check, Context, MainScenario, Outcome } from "../check.ts";
import type { Failure } from "../judge.ts";

const folder = "src/assembly/test/";
const mainTag = "@principal";

export const scenarios: Check = {
  name: "cenários",
  full: true,
  jobs: (context) =>
    chosenFeatures(context).map((file) => ({
      name: `cenários: ${file}`,
      run: () => runFeature(context, file),
    })),
};

export function features({ files }: Context): readonly string[] {
  return files.filter((file) => file.startsWith(folder) && file.endsWith(".feature"));
}

function chosenFeatures(context: Context): readonly string[] {
  const { suite, files } = context.selection.assemblyTests;
  const main = mainFeatures(context);
  return features(context).filter(
    (file) => suite === "all" || files.includes(file) || (suite === "main" && main.includes(file)),
  );
}

export function mainFeatures(context: Context): readonly string[] {
  return features(context).filter((file) =>
    readFileSync(join(context.root, file), "utf8").split("\n").flatMap(tagsOf).includes(mainTag),
  );
}

/** As in Gherkin: a space between two tags is optional, and a comment may follow them. */
function tagsOf(line: string): readonly string[] {
  const [tags = ""] = line.trim().split(/\s#/);
  return tags.startsWith("@") ? tags.split(/(?=@)/).map((tag) => tag.trim()) : [];
}

async function runFeature({ root, files, programs }: Context, feature: string): Promise<Outcome> {
  const messagesFile = join(await mkdtemp(join(programs.folder, "scenarios-")), "messages");
  const support = files.filter(
    (file) => file.startsWith(folder) && file.endsWith(".ts") && !file.endsWith(".test.ts"),
  );
  const { stdout, stderr } = await programs.run(
    process.execPath,
    [
      "node_modules/@cucumber/cucumber/bin/cucumber.js",
      ...support.flatMap((file) => ["--import", file]),
      "--format",
      `message:${messagesFile}`,
      feature,
    ],
    { cwd: root },
  );
  const messages = existsSync(messagesFile) ? await readFile(messagesFile, "utf8") : "";
  const outcome = judgeScenarios(feature, messages, `${stdout}${stderr}`.trim());
  return { ...outcome, judgedFiles: [feature] };
}

/** Only the fields that the judgement reads. */
type Message = {
  readonly gherkinDocument?: { readonly feature?: Block };
  readonly parseError?: { readonly message: string };
  readonly pickle?: Pickle;
  readonly testCase?: {
    readonly id: string;
    readonly pickleId: string;
    readonly testSteps: readonly { readonly id: string; readonly pickleStepId?: string }[];
  };
  readonly testCaseStarted?: { readonly id: string; readonly testCaseId: string };
  readonly testStepFinished?: {
    readonly testCaseStartedId: string;
    readonly testStepId: string;
    readonly testStepResult: StepResult;
  };
  readonly testCaseFinished?: { readonly testCaseStartedId: string };
  readonly testRunFinished?: { readonly success: boolean };
};
type Block = {
  readonly children: readonly {
    readonly rule?: Block;
    readonly scenario?: { readonly id: string; readonly name: string };
  }[];
};
type Pickle = {
  readonly id: string;
  readonly name: string;
  readonly astNodeIds: readonly string[];
  readonly tags: readonly { readonly name: string }[];
  readonly steps: readonly { readonly id: string; readonly text: string }[];
};
type StepResult = {
  readonly status: string;
  readonly message?: string;
  readonly duration: { readonly seconds: number; readonly nanos: number };
};

const statusTexts: Readonly<Record<string, string>> = {
  UNDEFINED: "passo sem definição",
  PENDING: "passo pendente",
  AMBIGUOUS: "passo com mais de uma definição",
  SKIPPED: "passo pulado",
  FAILED: "passo que falhou",
};

/**
 * Cucumber exits with zero in cases of failure, so its messages decide: the run has to end, with at
 * least one scenario, and every scenario has to pass. `output` is what it wrote, for the reason.
 */
export function judgeScenarios(file: string, text: string, output: string): Outcome {
  const messages = parseMessages(text);
  const pickles = messages.flatMap(({ pickle }) => pickle ?? []);
  const results = pickles.map((pickle) => ({ pickle, ...executionOf(pickle, messages) }));
  const known = new Set(pickles.flatMap(({ astNodeIds }) => astNodeIds));
  const failures: Failure[] = [
    ...results.flatMap((result) => {
      const reason = scenarioFailure(result);
      return reason === null ? [] : [{ where: `${file} > ${result.pickle.name}`, reason }];
    }),
    ...messages
      .flatMap(({ gherkinDocument }) => declared(gherkinDocument?.feature))
      .filter(({ id }) => !known.has(id))
      .map(({ name }) => ({ where: `${file} > ${name}`, reason: "esquema sem exemplos" })),
  ];
  const reason = runFailure(messages, output, failures.length > 0);
  return {
    failures: reason === null ? failures : [{ where: file, reason }, ...failures],
    mainScenarios: results.flatMap((result) => mainScenario(file, result)),
  };
}

function runFailure(messages: readonly Message[], output: string, hasFailure: boolean) {
  const parseError = messages.find((message) => message.parseError)?.parseError;
  if (parseError) return parseError.message;
  const end = messages.find(({ testRunFinished }) => testRunFinished)?.testRunFinished;
  if (!end) return `o processo terminou antes dos cenários: ${output}`;
  if (!messages.some(({ pickle }) => pickle)) return "nenhum cenário no arquivo";
  // A hook of the whole run belongs to no scenario.
  return end.success || hasFailure ? null : `a execução não teve sucesso: ${output}`;
}

type Execution = {
  readonly pickle: Pickle;
  readonly ended: boolean;
  /** The text of each step, or null for a hook. */
  readonly steps: readonly (StepResult & { readonly text: string | null })[];
  readonly milliseconds: number;
};

function executionOf(pickle: Pickle, messages: readonly Message[]): Omit<Execution, "pickle"> {
  const testCase = messages.find((message) => message.testCase?.pickleId === pickle.id)?.testCase;
  const started = messages.find(
    ({ testCaseStarted }) => testCaseStarted && testCaseStarted.testCaseId === testCase?.id,
  )?.testCaseStarted;
  const textOf = (id: string) => {
    const pickleStep = testCase?.testSteps.find((step) => step.id === id)?.pickleStepId;
    return pickle.steps.find((step) => step.id === pickleStep)?.text ?? null;
  };
  const steps = messages
    .flatMap(({ testStepFinished }) => testStepFinished ?? [])
    .filter(({ testCaseStartedId }) => testCaseStartedId === started?.id)
    .map(({ testStepId, testStepResult }) => ({ ...testStepResult, text: textOf(testStepId) }));
  return {
    ended: messages.some(
      ({ testCaseFinished: end }) => end && end.testCaseStartedId === started?.id,
    ),
    steps,
    milliseconds: steps.reduce(
      (sum, { duration }) => sum + duration.seconds * 1000 + duration.nanos / 1e6,
      0,
    ),
  };
}

/** Null when it passed. */
function scenarioFailure({ pickle, ended, steps }: Execution): string | null {
  if (!ended) return "o cenário não terminou";
  if (pickle.steps.length === 0) return "cenário sem nenhum passo";
  // The first one says the cause: the steps after it are only skipped.
  const bad = steps.find(({ status }) => status !== "PASSED");
  if (!bad) return null;
  const reason = `${statusTexts[bad.status] ?? bad.status}: ${bad.text ?? "gancho do cenário"}`;
  return bad.message ? `${reason}\n${bad.message}` : reason;
}

function mainScenario(file: string, { pickle, milliseconds }: Execution): readonly MainScenario[] {
  if (!pickle.tags.some(({ name }) => name === mainTag)) return [];
  return [{ file, name: pickle.name, milliseconds }];
}

function declared(block: Block | undefined): readonly { id: string; name: string }[] {
  return (block?.children ?? []).flatMap(({ rule, scenario }) => scenario ?? declared(rule));
}

/** A process that died may have left half a line at the end. */
function parseMessages(text: string): readonly Message[] {
  return text
    .split("\n")
    .slice(0, -1)
    .map((line) => JSON.parse(line));
}
