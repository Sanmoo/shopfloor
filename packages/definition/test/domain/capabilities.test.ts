import { expect, test } from "vitest";
import { futureCapabilities } from "../../src/domain/capabilities.ts";
import { diagnosticsOf } from "./diagnostics.ts";
import { changed, type ExampleFiles } from "./example.ts";

const factory = "factory.yaml";
const builder = "agents/builder.yaml";
const standard = "processes/standard.yaml";
const S = "processes/standard.entries.implement";

const found = (files: ExampleFiles, table = futureCapabilities) =>
  diagnosticsOf(files, table).map(({ code, path }) => [code, path]);

const inTarget = (text: string) =>
  changed(factory, "repository: acme/api\n", `repository: acme/api\n    ${text}\n`);
const inSource = (text: string) => changed(factory, "target: shop }", `target: shop, ${text} }`);
const asStep = (text: string) => changed(standard, "    - choose:", `    - ${text}\n    - choose:`);
const inField = (text: string) => changed(standard, "alerts: { type: alerts }", `alerts: ${text}`);
const inCase = (text: string) =>
  changed(
    standard,
    "            - end: nothing",
    `            - ${text}\n            - end: nothing`,
  );
const inCondition = (text: string) =>
  changed(standard, "value: build.change.exists, is: false", text);

/** `without`: what it is when the table does not have it. null: the form is right, and someone else judges it. */
type Row = {
  readonly name: string;
  readonly files: ExampleFiles;
  readonly path: string;
  readonly stage: string;
  readonly without: readonly [code: string, path: string] | null;
};
const row = (
  name: string,
  files: ExampleFiles,
  path: string,
  without: Row["without"] = ["unknown-field", path],
): Row => ({ name, files, path, stage: futureCapabilities[name]!, without });

const show = `${S}[2].show[0]`;
const when = `${S}[1].cases[0].when`;

test.each<Row>([
  row("targets.*.stacking", inTarget("stacking: { x: 1 }"), "targets.api.stacking"),
  row(
    "targets.*.commands",
    changed(factory, "  base: main", "  base: main\n  commands: {}"),
    "targetDefaults.commands",
  ),
  row("factory.triage", changed(factory, "version: 1", "version: 1\ntriage: {}"), "triage"),
  row(
    "processes.entries.judge",
    changed(standard, "entries:", "entries:\n  judge: []"),
    "processes/standard.entries.judge",
  ),
  row("step.parallel", asStep("{ wait: all, parallel: [{ activity: x }] }"), `${S}[1]`, [
    "unknown-field",
    `${S}[1].wait`,
  ]),
  row("step.parallel", inCase("parallel: []"), `${S}[1].cases[0].steps[0]`, [
    "unknown-field",
    `${S}[1].cases[0].steps[0].parallel`,
  ]),
  row(
    "step.parallel",
    changed(standard, "{ steps: [] }", "{ steps: [{ parallel: [] }] }"),
    `${S}[1].otherwise.steps[0]`,
    ["unknown-field", `${S}[1].otherwise.steps[0].parallel`],
  ),
  row(
    "activity.session",
    changed(standard, "sandbox: heavy", "sandbox: heavy\n      session: x"),
    `${S}[0].session`,
  ),
  row(
    "agents.models[1]",
    changed(builder, "[sonnet]", "[sonnet, opus, 3]"),
    "agents/builder.models[1]",
    ["invalid-value", "agents/builder.models"],
  ),
  row(
    "agents.tools[]: fetchBase",
    changed(builder, "[read,", "[fetchBase,"),
    "agents/builder.tools[0]",
  ),
  row(
    "targets.*.allowedDestinations[]: public-web",
    changed(factory, '"mcp:logs"]', "public-web]"),
    "targets.api.allowedDestinations[1]",
    null,
  ),
  row(
    "field.type: choice",
    inField("{ type: choice, options: [a], color: x }"),
    `${S}[0].result.alerts.type`,
  ),
  row(
    "profiles.*.provider: openai",
    changed(factory, "provider: claude-bridge", "provider: openai"),
    "profiles.sonnet.provider",
    null,
  ),
  row(
    "sources.*.tracker: jira",
    changed(factory, "tracker: github, target: shop", "site: x, tracker: jira"),
    "sources.shop-issues.tracker",
    ["capability-not-in-release", "sources.shop-issues.site"],
  ),
  row("targets.*.base: null", inTarget("base:"), "targets.api.base", [
    "invalid-value",
    "targets.api.base",
  ]),
  row(
    "reference: <passo>.result",
    changed(standard, "build.result.title", "build.result"),
    `${S}[2].title`,
    ["invalid-value", `${S}[2].title`],
  ),
  row(
    "reference: <passo>.outputs.*",
    changed(standard, "build.result.alerts", "x.outputs.y"),
    `${show}.value`,
    ["invalid-value", `${show}.value`],
  ),
  row("reference: inputs.*", changed(standard, "build.result.body", "inputs.x"), `${S}[2].body`, [
    "invalid-value",
    `${S}[2].body`,
  ]),
  row(
    "reference: <passo>.change.hasPullRequest",
    inCondition("value: build.change.hasPullRequest, is: true"),
    `${when}.value`,
    ["invalid-value", `${when}.value`],
  ),
  row(
    "case.when.value: <passo>.result.*",
    inCondition("value: build.result.score, atLeast: 3"),
    `${when}.value`,
    ["capability-not-in-release", `${when}.atLeast`],
  ),
  row(
    "case.when.atLeast",
    inCondition("value: build.change.exists, atLeast: 3"),
    `${when}.atLeast`,
  ),
  row(
    "show.template",
    changed(
      standard,
      "show: [{ value: build.result.alerts }]",
      "show: [{ value: build.result.alerts, template: x }]",
    ),
    `${show}.template`,
  ),
  row(
    "show.template",
    changed(standard, "{ title: Por que", "{ template: x, title: Por que"),
    `${S}[1].cases[0].steps[0].show[0].template`,
  ),
])("$name comes in the stage $stage", ({ name, files, path, stage, without }) => {
  const diagnostics = diagnosticsOf(files);
  expect(diagnostics).toMatchObject([{ code: "capability-not-in-release", path }]);
  expect(diagnostics[0]!.message).toContain(` ${stage}.`);

  const { [name]: _row, ...table } = futureCapabilities;
  const others = found(files, table);
  expect(without === null ? others : others.filter((other) => other[1] === without[1])).toEqual(
    without === null ? [] : [without],
  );
});

test.each([
  {
    name: "a step beside an activity",
    files: changed(standard, "sandbox: heavy", "sandbox: heavy\n      parallel: []"),
    path: `${S}[0].parallel`,
  },
  {
    name: "a field of an agent in a target",
    files: inTarget("publicPageHosts: []"),
    path: "targets.api.publicPageHosts",
  },
  {
    name: "an Entry at the root",
    files: changed(factory, "version: 1", "version: 1\nrepair: {}"),
    path: "repair",
  },
  {
    name: "an operator at the root",
    files: changed(factory, "version: 1", "version: 1\ncase: { when: { all: [] } }"),
    path: "case",
  },
  {
    name: "a tool as a type",
    files: inField("{ type: askQuestion }"),
    path: `${S}[0].result.alerts.type`,
  },
  {
    name: "a field of a source in `sourceDefaults`",
    files: changed(factory, "sourceDefaults: {", "sourceDefaults: { priority: 1,"),
    path: "sourceDefaults.priority",
  },
])("out of its place, it is an unknown field: $name", ({ files, path }) => {
  expect(found(files)).toEqual([["unknown-field", path]]);
});

test("`null` is not a capability where there is nothing to inherit", () => {
  expect(found(changed(factory, "repository: acme/shop", "repository:"))).toEqual([
    ["invalid-value", "targets.shop.repository"],
  ]);
  expect(found(changed(factory, "base: main", "base:"))).toEqual([
    ["invalid-value", "targets.shop.base"],
    ["invalid-value", "targets.api.base"],
  ]);
  expect(found(inTarget('base: "null"'))).toEqual([]);
});

test("two in the same source are two", () => {
  expect(found(inSource("priority: 1, retroLabel: x"))).toEqual([
    ["capability-not-in-release", "sources.shop-issues.priority"],
    ["capability-not-in-release", "sources.shop-issues.retroLabel"],
  ]);
});
