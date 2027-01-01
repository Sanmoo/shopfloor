import { readFileSync } from "node:fs";
import { relative } from "node:path";
import {
  CucumberExpression,
  ParameterType,
  ParameterTypeRegistry,
} from "@cucumber/cucumber-expressions";
import {
  AstBuilder,
  compile,
  dialects,
  GherkinClassicTokenMatcher,
  Parser,
} from "@cucumber/gherkin";
import { assert, describe, expect, test, type TestContext } from "vitest";

/** What each parameter of a step is in the code. `{time}` is `22:00:00`; `{code}` comes between backticks, which stay out. */
type Parameters = { int: number; word: string; time: string; code: string };
/** What a step receives: its parameters and, when its text ends with `:`, the rows of its table. */
type Values<Text> = Text extends `${string}{${infer Name extends keyof Parameters}}${infer Rest}`
  ? [Parameters[Name], ...Values<Rest>]
  : Text extends `${string}:`
    ? [string[][]]
    : [];
/** What each text runs, in the world of the scenario. */
type Steps<World, Text extends string> = {
  [T in Text]: (world: World, ...values: Values<T>) => void | Promise<void>;
};
type Step = ReturnType<typeof compile>[number]["steps"][number];

const registry = new ParameterTypeRegistry();
const same = (text: string) => text;
const checksSoFar = () => expect.getState().assertionCalls;
registry.defineParameterType(new ParameterType("time", /\d\d:\d\d:\d\d/, null, same));
registry.defineParameterType(new ParameterType("code", /`([^`]+)`/, null, same));

/** Refuses every line that would not run, unless it is a comment. */
function parse(path: string, newId: () => string) {
  const text = readFileSync(path, "utf8");
  const matcher = new GherkinClassicTokenMatcher();
  const row = matcher.match_TableRow.bind(matcher);
  // The parser drops what comes after the last `|`.
  matcher.match_TableRow = (token) =>
    /(?<!\\)\|\s*$/.test(token.line.trimmedLineText) && row(token);
  // «Other» is any line at all: a step with a mistake in its keyword would be a description.
  matcher.match_Other = matcher.match_Empty.bind(matcher);
  matcher.match_TagLine = matcher.match_DocStringSeparator = () => false;
  try {
    return new Parser(new AstBuilder(newId), matcher).parse(text);
  } catch (cause) {
    const help =
      "the first line is «# language: pt», free text starts with «#», a row ends with «|», and there is no tag or text block";
    throw new Error(`${path}: ${help}\n${String(cause)}`, { cause });
  }
}

function read(path: string) {
  let ids = 0;
  const newId = () => String(ids++);
  const document = parse(path, newId);
  const { name = "", language = "", children = [], location } = document.feature ?? {};
  const rules = children.flatMap(({ rule }) => rule ?? []);
  const blocks = children.flatMap((child) => child.rule?.children ?? [child]);
  const steps = blocks.flatMap(({ background, scenario }) => (background ?? scenario)!.steps);
  return {
    name,
    groups: [{ location, children: blocks }, ...rules],
    written: blocks.flatMap(({ scenario }) => scenario ?? []),
    outline: dialects[language]?.scenarioOutline ?? [],
    lines: new Map(steps.map(({ id, location: { line } }) => [id, line])),
    /** What there is to run: a scenario, or one for each example of an outline. */
    runs: compile(document, path, newId),
  };
}

/** What would pass in the file without proving what is written. */
function emptyIn(path: string, { groups, written, outline }: ReturnType<typeof read>): string[] {
  const problems = groups
    .filter(({ children }) => !children.some(({ scenario }) => scenario))
    .map(({ location }) => `${path}:${location?.line ?? 1}: no scenario`);
  for (const { background } of groups.flatMap(({ children }) => children))
    if (background?.steps.length === 0)
      problems.push(`${path}:${background.location.line}: a set-up without steps`);
  for (const { name, keyword, steps, examples, location } of written) {
    const place = `${name} (${path}:${location.line})`;
    if (!steps.some(({ keywordType }) => keywordType === "Outcome"))
      problems.push(`${place}: no «Então»`);
    if (
      (examples.length === 0 && outline.includes(keyword)) ||
      examples.some(({ tableBody }) => tableBody.length === 0)
    )
      problems.push(`${place}: no example`);
    const text = JSON.stringify([name, steps]);
    const columns = examples.flatMap(({ tableHeader }) => tableHeader?.cells ?? []);
    for (const { value } of columns.filter((each) => !text.includes(`<${each.value}>`)))
      problems.push(`${place}: no step uses the column «${value}»`);
  }
  return problems;
}

/**
 * Tests only. Runs, as tests, the scenarios of the `.feature` next to `file`, the `.test.ts` with
 * the same name. `begin` starts each one, and what it returns goes to every step. The text of a
 * step is a Cucumber expression, in which `(`, `{` and `/` need a `\\` before them. What would pass
 * without proving anything fails the whole file. `common`: steps of many files, of which this one
 * may leave some out.
 */
export function scenarios<World, const Text extends string, const Common extends string = never>(
  file: string,
  begin: (t: TestContext) => Promise<World>,
  steps: Steps<World, Text>,
  common?: Steps<World, Common>,
): void {
  const path = relative(process.cwd(), file.replace(/\.test\.ts$/, ".feature"));
  const feature = read(path);
  const problems = emptyIn(path, feature);
  const known = [steps, common ?? {}].flatMap((all) =>
    Object.entries(all as Record<string, (world: World, ...values: never[]) => unknown>).map(
      ([text, run]) => ({ text, run, expression: new CucumberExpression(text, registry) }),
    ),
  );
  const unused = new Set(Object.keys(steps));

  const bind = ({ text, type, argument, astNodeIds }: Step) => {
    const place = `${text} (${path}:${feature.lines.get(astNodeIds[0]!)})`;
    const table = argument?.dataTable?.rows.map(({ cells }) => cells.map(({ value }) => value));
    const found = known.flatMap((step) => {
      const values = step.expression.match(text)?.map((each) => each.getValue(null));
      return values ? [{ ...step, values: [...values, ...(table ? [table] : [])] }] : [];
    });
    for (const each of found) unused.delete(each.text);
    if (found.length !== 1) problems.push(`${place}: ${found.length} steps match`);
    else if (found[0]!.values.length > 0 && found[0]!.run.length <= found[0]!.values.length)
      problems.push(`${place}: its code ignores a value`);
    for (const [name] of JSON.stringify([text, table]).matchAll(/<[^<>"]+>/g))
      problems.push(`${place}: «${name}» is not a column of its examples`);
    if (type === "Unknown") problems.push(`${place}: its keyword does not say if it is a check`);
    if (text.endsWith(":") !== (table !== undefined))
      problems.push(`${place}: a table comes after «:», and only a table`);
    return { place, isCheck: type === "Outcome", ...found[0]! };
  };
  const bound = feature.runs.map(({ name, steps }) => ({ name, steps: steps.map(bind) }));
  problems.push(...[...unused].map((text) => `${path}: no scenario uses «${text}»`));
  if (problems.length > 0) throw new Error([...new Set(problems)].join("\n"));

  describe(`${feature.name}`, () => {
    for (const { name, steps } of bound)
      test(`${name}`, async (t) => {
        // The checks of another test would count as the ones of a step.
        assert(!t.task.concurrent, "a scenario never runs beside another test of its file");
        let at = path;
        // What Vitest shows. An error may not let its message change, and a timeout is not thrown here.
        t.onTestFailed(({ task }) => {
          for (const error of task.result!.errors!) error.message = `${at}\n${error.message}`;
        });
        const world = await begin(t);
        for (const { place, isCheck, run, values } of steps) {
          // `expect.soft` fails without throwing.
          if (t.task.result!.state === "fail") break;
          at = place;
          const before = checksSoFar();
          await run(world, ...(values as never[]));
          assert(!isCheck || checksSoFar() > before, "no `expect` ran in it");
        }
      });
  });
}
