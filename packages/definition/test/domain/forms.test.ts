import { expect, test } from "vitest";
import { diagnosticsOf } from "./diagnostics.ts";
import { changed, example, type ExampleFiles, withFile } from "./example.ts";

const factory = "factory.yaml";
const builder = "agents/builder.yaml";
const reviewer = "agents/spec-reviewer.yaml";
const standard = "processes/standard.yaml";
const header = "skills/tdd/SKILL.md";
const S = "processes/standard.entries.implement";

const found = (files: ExampleFiles) => diagnosticsOf(files).map(({ code, path }) => [code, path]);

/** One field: where it is in the example, what goes there, and which values fit or not. */
type Field = {
  readonly path: string;
  readonly file: string;
  readonly from: string;
  readonly to: (value: string) => string;
  readonly fits: readonly string[];
  readonly refused: readonly string[];
};

const field = (
  path: string,
  file: string,
  [before, value, after]: readonly [string, string, string],
  fits: readonly string[],
  refused: readonly string[],
): Field => ({
  path,
  file,
  from: before + value + after,
  to: (other) => before + other + after,
  fits,
  refused,
});

const long = (length: number) => "a".repeat(length);
const names = {
  fits: [long(63), "a-1"],
  refused: [long(64), "1a", "aB", "a_b", '""', "3", "[]", ""],
};
const flags = { fits: ["true", "false"], refused: ['"true"', "yes", ""] };
const counts = {
  fits: ["1", "9007199254740991"],
  refused: ["0", "1.5", "9007199254740992", '"1"'],
};
const costs = { fits: ["0.01", "0.29", "1000"], refused: ["0", "-1", "0.001", "x"] };

const fields: readonly Field[] = [
  field("profiles.sonnet.harness", factory, ["harness: ", "pi", ","], [], ["codex"]),
  field(
    "profiles.sonnet.provider",
    factory,
    ["provider: ", "claude-bridge", ","],
    ["acme", "X Y"],
    ['""', "1"],
  ),
  field(
    "profiles.sonnet.model",
    factory,
    ["model: ", "claude-sonnet-5-6", ","],
    ["x"],
    ['""', "5"],
  ),
  field("profiles.sonnet.reasoning", factory, ["reasoning: ", "high", ","], ["x"], ['""']),
  field(
    "profiles.sonnet.credential",
    factory,
    ["credential: ", "claude-login", " }"],
    [long(64), "_a", "-a", "a.b"],
    [long(65), ".a", "a/b", "a b"],
  ),
  field(
    "mcpServers.logs.credential",
    factory,
    ["credential: ", "logs-mcp", " }"],
    ["x"],
    ["a/b", ""],
  ),
  field(
    "mcpServers.logs.url",
    factory,
    ["url: ", '"https://mcp.logs.example/mcp"', ","],
    ["http://localhost:8080/mcp?a=1"],
    [
      "ftp://a/b",
      "mcp.logs.example",
      '"http://a b"',
      '"http://["',
      "https://user@a/b",
      "https://user:pass@a/b",
      "https://:pass@a/b",
      '"https://a/b#c"',
    ],
  ),
  field(
    "targets.shop.repository",
    factory,
    ["shop: { repository: ", "acme/shop", " }"],
    ["a.b/c_d-1"],
    ["acme", "a/b/c", "../b", "a/..", "/b", "https://github.com/a/b"],
  ),
  field(
    "targets.api.base",
    factory,
    ["repository: acme/api", "", ""],
    ["feature/x", "ação", "a@b"].map((name) => `\n    base: ${name}`),
    [
      "a b",
      "a~1",
      "a^",
      '"a:b"',
      "a?",
      "a*",
      '"a[b"',
      '"a\\\\b"',
      '"a@{1}"',
      "a..b",
      "a//b",
      "-a",
      "/a",
      "a/",
      "a.",
      ".a",
      "a/.b",
      "a.lock",
      "a.lock/b",
      '"@"',
      '"a\\tb"',
      '""',
    ].map((name) => `\n    base: ${name}`),
  ),
  field(
    "targets.api.branchPrefix",
    factory,
    ["repository: acme/api", "", ""],
    [long(40), "a/b.c_d-", "x/"].map((name) => `\n    branchPrefix: ${name}`),
    [long(41), "/a", "-a", "a..b", "a//b", "a/.b", "a.lock/", "a.lock", "a.", "a b", "é", '""'].map(
      (name) => `\n    branchPrefix: ${name}`,
    ),
  ),
  field(
    "targets.api.openPullRequestAs",
    factory,
    ["repository: acme/api", "", ""],
    ["ready", "draft"].map((name) => `\n    openPullRequestAs: ${name}`),
    ["\n    openPullRequestAs: closed"],
  ),
  field(
    "targets.api.changesWorkflows",
    factory,
    ["repository: acme/api", "", ""],
    flags.fits.map((name) => `\n    changesWorkflows: ${name}`),
    ['\n    changesWorkflows: "true"'],
  ),
  field(
    "targets.api.environment.name",
    factory,
    ["definition, name: ", "api", " }"],
    [],
    names.refused,
  ),
  field(
    "targets.api.environment.from",
    factory,
    ["environment: { from: ", "definition, name: api", " }"],
    ["target"],
    ["both", "both, name: api"],
  ),
  field(
    "targets.api.environment",
    factory,
    ["environment: ", "{ from: definition, name: api }", ""],
    [],
    ["target", "[]"],
  ),
  field(
    "targets.api.allowedDestinations",
    factory,
    ["allowedDestinations: ", '[claude-bridge, "mcp:logs"]', ""],
    ["[]"],
    ["claude-bridge"],
  ),
  field(
    "targets.api.allowedDestinations[1]",
    factory,
    ["[claude-bridge, ", '"mcp:logs"', "]"],
    ["other"],
    ['"mcp:"', '"web:logs"', "claude-bridge", "1"],
  ),
  field(
    "sources.shop-issues.tracker",
    factory,
    ["shop-issues: { tracker: ", "github", ","],
    [],
    ["gitlab"],
  ),
  field("sources.shop-issues.target", factory, ["target: ", "shop", " }"], [], names.refused),
  field(
    "sources.shop-issues.admissionLabel",
    factory,
    ["target: shop", "", " }"],
    [", admissionLabel: a b"],
    [', admissionLabel: ""'],
  ),
  field(
    "agents/builder.description",
    builder,
    ["description: ", "Implementa o Ticket.", ""],
    [long(500), "🏭".repeat(500)],
    [long(501), '""', "1"],
  ),
  field(
    "agents/builder.models[0]",
    builder,
    ["models: [", "sonnet", "]"],
    [],
    names.refused.slice(0, 5),
  ),
  field(
    "agents/builder.tools",
    builder,
    ["tools: ", "[read, bash, edit, write, readTracker, requestPreservation]", ""],
    ["[read]"],
    ["[]", "read"],
  ),
  field("agents/builder.tools[1]", builder, ["[read, ", "bash", ","], [], ["read"]),
  field("agents/builder.skills", builder, ["skills: ", "[tdd]", ""], ["[]"], ["tdd"]),
  field("agents/builder.skills[1]", builder, ["skills: [tdd", "", "]"], [], [", tdd", ", TDD"]),
  field(
    "agents/builder.delegates[1]",
    builder,
    ["delegates: [spec-reviewer", "", "]"],
    [],
    [", spec-reviewer"],
  ),
  field(
    "agents/builder.mcp",
    builder,
    ["mcp: ", "{ logs: [search_logs] }", ""],
    ["{}"],
    ["[logs]"],
  ),
  field(
    "agents/builder.mcp.logs",
    builder,
    ["logs: ", "[search_logs]", " }"],
    ["[a.b, C]"],
    ["[]", "all"],
  ),
  field(
    "agents/builder.mcp.logs[1]",
    builder,
    ["[search_logs", "", "]"],
    [],
    [", search_logs", ', ""'],
  ),
  field("agents/builder.mcp.Logs", builder, ["mcp: { ", "logs", ":"], [], ["Logs"]),
  field(
    "agents/spec-reviewer.systemPrompt",
    reviewer,
    ["[sonnet]", "", ""],
    ["\nsystemPrompt: prompts/build.md"],
    ["build", "prompts/build", "prompts/a/b.md", "prompts/Build.md", "skills/build.md"].map(
      (name) => `\nsystemPrompt: ${name}`,
    ),
  ),
  field(
    "processes/standard.description",
    standard,
    ["description: ", "Uma atividade, com a revisão feita pelo próprio agente.", ""],
    [long(500)],
    [long(501)],
  ),
  field(
    "processes/standard.limits.total.minutes",
    standard,
    ["minutes: ", "180", ","],
    ["90", "9007199254740991"],
    counts.refused,
  ),
  field(
    "processes/standard.limits.total.costUsd",
    standard,
    ["180, costUsd: ", "20", " }"],
    ["20.01"],
    costs.refused,
  ),
  field(
    "processes/standard.limits.activity.attempts",
    standard,
    ["attempts: ", "3", ","],
    counts.fits,
    counts.refused,
  ),
  field(
    "processes/standard.limits.activity.minutes",
    standard,
    ["minutes: ", "90", ","],
    ["1"],
    counts.refused,
  ),
  field(
    "processes/standard.limits.activity.costUsd",
    standard,
    ["costUsd: ", "12.5", " }"],
    costs.fits.slice(0, 2),
    costs.refused,
  ),
  field(
    `${S}[0].activity`,
    standard,
    ["activity: ", "build", "\n"],
    [],
    [...names.refused, "inputs"],
  ),
  field(`${S}[0].agent`, standard, ["agent: ", "builder", "\n"], [], names.refused),
  field(`${S}[0].prompt`, standard, ["prompt: ", "prompts/build.md", "\n"], [], ["build.md"]),
  field(`${S}[0].sandbox`, standard, ["sandbox: ", "heavy", "\n"], [], ["medium", ""]),
  field(
    `${S}[0].modifiesChange`,
    standard,
    ["modifiesChange: ", "true", "\n"],
    [],
    ["yes", '"false"'],
  ),
  field(
    `${S}[0].limits.attempts`,
    standard,
    ["sandbox: heavy", "", "\n"],
    ["\n      limits: { attempts: 1 }", "\n      limits: { costUsd: 1 }"],
    ["\n      limits: { attempts: 0 }"],
  ),
  field(`${S}[0].result.alerts`, standard, ["alerts: ", "{ type: alerts }", ""], [], ["alerts"]),
  field(
    `${S}[0].result.body.maxLength`,
    standard,
    ["maxLength: ", "20000", ","],
    ["1"],
    counts.refused,
  ),
  field(
    `${S}[0].result.body.requiredWhen`,
    standard,
    ["maxLength: 20000, requiredWhen: ", "noPullRequest", " }"],
    ["noNewVersion"],
    ["always"],
  ),
  field(
    `${S}[0].result.body.optional`,
    standard,
    ["maxLength: 20000", ", requiredWhen: noPullRequest", " }"],
    [", optional: false"],
    [", optional: 1", ", optional: true, requiredWhen: noPullRequest"],
  ),
  field(
    `${S}[1].choose`,
    standard,
    ["choose: ", "has-change", "\n"],
    [long(63)],
    [long(64), "inputs"],
  ),
  field(`${S}[1].cases`, standard, ["cases:\n", standardCase(), ""], [], ["        []\n"]),
  field(
    `${S}[1].cases[0].when.value`,
    standard,
    ["value: ", "build.change.exists", ","],
    [],
    ["build.change", "build.change.other", "exists"],
  ),
  field(
    `${S}[1].cases[0].steps[0].outcome`,
    standard,
    ["outcome: ", "needsIntervention", "\n"],
    ["complete"],
    ["failed"],
  ),
  field(
    `${S}[1].cases[0].steps[0].show[0].title`,
    standard,
    ["title: ", "Por que nada mudou", ","],
    [long(120)],
    [long(121), '""'],
  ),
  field(`${S}[1].otherwise.steps`, standard, ["steps: ", "[]", " }"], [], ["build", ""]),
  field(`${S}[1].otherwise.steps[0]`, standard, ["steps: [", "", "] }"], [], ["build", "{}"]),
  field(`${S}[2].publish`, standard, ["publish: ", "pull-request", "\n"], [], ["branch"]),
  field(
    `${S}[2].title`,
    standard,
    ["title: ", "build.result.title", "\n"],
    ["build.result.other", `build.result.${long(63)}`],
    [
      "build",
      "title",
      "Build.result.title",
      "build.result.Title",
      "a.b.c",
      `build.result.${long(64)}`,
    ],
  ),
  field(
    `${S}[2].limits.costUsd`,
    standard,
    ["publish: pull-request", "", "\n"],
    ["\n      limits: { attempts: 1 }"],
    ["\n      limits: { costUsd: 1 }"],
  ),
  field(
    `${S}[2].show`,
    standard,
    ["show: ", "[{ value: build.result.alerts }]", ""],
    ["[]"],
    ["build.result.alerts"],
  ),
  field(`${S}[3].end`, standard, ["end: ", "published", "\n"], [long(63)], [long(64), "inputs"]),
  field(
    "skills/tdd.description",
    header,
    ["description: ", "Escreve o teste antes.", ""],
    [long(1_024)],
    [long(1_025), '" "', "1"],
  ),
  field(
    "skills/tdd.name",
    header,
    ["name: tdd", "", ""],
    ["\nlicense: MIT\nallowed-tools: [x]"],
    [],
  ),
];

function standardCase(): string {
  const content = String(example[standard]!.content);
  return content.slice(content.indexOf("        - when:"), content.indexOf("      otherwise:"));
}

test.each(fields)(
  "$path takes only what the language says",
  ({ path, file, from, to, fits, refused }) => {
    const foundWith = (value: string) => [value, ...found(changed(file, from, to(value)))];

    expect(fits.map(foundWith)).toEqual(fits.map((value) => [value]));
    expect(refused.map(foundWith)).toEqual(
      refused.map((value) => [value, ["invalid-value", path]]),
    );
  },
);

test("a name of up to 63 characters is of a component, and 64 is not", () => {
  const named = (name: string) => withFile(`prompts/${name}.md`, { content: "x" });
  expect(found(named(long(63)))).toEqual([]);
  expect(found(named(long(64)))).toEqual([["unexpected-file", null]]);

  const profile = (name: string) =>
    changed(
      factory,
      "mcpServers:",
      `  ${name}: { harness: pi, provider: x, model: x, reasoning: x, credential: x }\nmcpServers:`,
    );
  expect(found(profile(long(63)))).toEqual([]);
  expect(found(profile(long(64)))).toEqual([["invalid-value", `profiles.${long(64)}`]]);
});

test("a condition compares only with `true` or `false`", () => {
  expect(found(changed(standard, "is: false", "is: 1"))).toEqual([
    ["type-mismatch", `${S}[1].cases[0].when.is`],
  ]);
});

test("a repeated item is found also beside another error", () => {
  expect(found(changed(reviewer, "[read, bash, readTracker]", "[bosh, read, read]"))).toEqual([
    ["invalid-value", "agents/spec-reviewer.tools[2]"],
    ["unknown-field", "agents/spec-reviewer.tools[0]"],
  ]);
});

test("a field of a result has a name of up to 63 characters, and a result has a field", () => {
  const files = withFile(standard, {
    content: String(example[standard]!.content).replace(
      /result:[^]*(?= {4}- choose)/,
      "result: ▮\n",
    ),
  });
  const result = (text: string) => changed(standard, "▮", text, files);
  const named = (length: number) => result(`{ ${long(length)}: { type: alerts } }`);

  expect(found(named(63))).toEqual([]);
  expect(found(named(64))).toEqual([["invalid-value", `${S}[0].result.${long(64)}`]]);
  expect(found(result("{}"))).toEqual([["invalid-value", `${S}[0].result`]]);
});

test.each(["profiles", "targets", "sources"])("there is at least one in `%s`", (group) => {
  const content = String(example[factory]!.content);
  const empty = content.replace(new RegExp(`^${group}:\n( .*\n)+`, "m"), `${group}: {}\n`);

  expect(found(withFile(factory, { content: empty }))).toEqual([["invalid-value", group]]);
});
