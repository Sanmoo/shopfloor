import { expect, test } from "vitest";
import type { DiagnosticCode } from "../../src/api/types.ts";
import { type Expected, diagnosticsOf, expectedIn, withoutTexts } from "./diagnostics.ts";
import { changed, example, type ExampleFiles, withFile, without } from "./example.ts";

type Example = {
  readonly name: string;
  readonly files: ExampleFiles;
  readonly found: readonly Expected[];
  /** What the Configuration reserves. */
  readonly reserved?: readonly string[];
};

/** The codes that no example here gives. */
type Elsewhere =
  // Of the application, when the source or a kept copy could not be read.
  | "not-read"
  // Only of who implements `candidate-validation`.
  | "destination-not-allowed"
  | "unsupported-model"
  | "claude-code-missing"
  | "several-subscription-logins"
  | "model-without-price"
  | "target-not-usable"
  | "environment-invalid"
  | "agent-in-use"
  | "live-destination-not-allowed"
  | "live-use-restricted";

const factory = "factory.yaml";
const builder = "agents/builder.yaml";
const reviewer = "agents/spec-reviewer.yaml";
const standard = "processes/standard.yaml";
const header = "skills/tdd/SKILL.md";
const S = "processes/standard.entries.implement";

/** One change in one file, and the only diagnostic it gives, in the same file. */
const one = (
  [file, from, to]: readonly [file: string, from: string, to: string],
  path: string | null,
  at?: string,
): Example => ({
  name: `${file}: ${to}`,
  files: changed(file, from, to),
  found: [{ path, file, ...(at !== undefined && { at }) }],
});

const warning = { severity: "warning" } as const;
/** Beside another error. */
const unused = { ...warning, code: "unused-component" } as const;
/** The same, when it is only a warning. */
const warned = (...given: Parameters<typeof one>): Example => {
  const { found, ...rest } = one(...given);
  return { ...rest, found: found.map((expected) => ({ ...expected, ...warning })) };
};

/** A file that has to go, or a folder. */
const misplaced = (path: string, blamed = path, kind?: "link" | "submodule"): Example => ({
  name: `${kind ?? "file"} ${path}`,
  files: withFile(path, { content: "x", ...(kind && { kind }) }),
  found: [{ path: null, file: blamed }],
});

const manyFiles = (count: number): ExampleFiles => ({
  ...example,
  ...Object.fromEntries(
    Array.from({ length: count - Object.keys(example).length }, (_, index) => [
      `skills/tdd/${index}.txt`,
      { content: "" },
    ]),
  ),
});
const mebibyte = 1024 * 1024;
const sizeOfExample = Object.values(example).reduce(
  (sum, { content }) => sum + Buffer.byteLength(content),
  0,
);
const inTotal = (size: number) =>
  withFile("skills/tdd/data", { content: "", size: size - sizeOfExample });
const sized = (path: string, size: number) => withFile(path, { ...example[path]!, size });

/** The process with only `build`, whose commits nobody takes. */
const unchanging = withFile(standard, {
  content: String(example[standard]!.content)
    .replace("      modifiesChange: true\n", "")
    .replaceAll(/, requiredWhen: \w+/g, "")
    .replace(/ {4}- choose:[^]*(?= {4}- end: published)/, ""),
});

/** A step after `build`, with an agent and a prompt that nobody else has to have. */
const second = `    - activity: review
      agent: spec-reviewer
      prompt: prompts/build.md
      sandbox: heavy
      result: { verdict: { type: text, maxLength: 9 } }
`;

const steps = String(example[standard]!.content).split(/^(?= {4}- )/m);
/** The `choose` goes before `build`. */
const chooseFirst = [0, 2, 1, 3, 4].map((index) => steps[index]).join("");
const publishFirst = [0, 3, 1, 2, 4].map((index) => steps[index]).join("");

/** With an agent that is not in the example. */
const report = `description: Só um relatório.
limits: { total: { minutes: 9, costUsd: 1 }, activity: { attempts: 1, minutes: 9, costUsd: 1 } }
entries:
  implement:
    - activity: report
      agent: writer
      prompt: prompts/build.md
      sandbox: heavy
      result: { text: { type: text, maxLength: 9 } }
    - { end: reported, outcome: complete }
`;
/** `api` with another process, whose agent has that tool. */
const reportOf = (tool: string): Example => ({
  name: `another process, with ${tool}`,
  files: changed(factory, "acme/api", "acme/api\n    implementation: report", {
    ...withFile("processes/report.yaml", { content: report }),
    "agents/writer.yaml": {
      content: `description: x\nmodels: [sonnet]\ntools: [read, ${tool}]\n`,
    },
  }),
  found: [
    {
      ...warning,
      path: "processes/report.entries.implement[0].agent",
      file: "processes/report.yaml",
      at: "agent: ▮writer",
    },
  ],
});

const examples = {
  "unsupported-version": [
    one([factory, "version: 1", "version: 2"], "version", "version: ▮2"),
    one([factory, "version: 1", 'version: "1"'], "version", 'version: ▮"1"'),
    one([factory, "version: 1\n", ""], "version", "▮profiles:"),
    {
      name: "with other errors",
      files: changed(factory, "version: 1", "version: 2\nx: 1", without(standard)),
      found: [{ path: "version", file: factory, at: "version: ▮2" }],
    },
    {
      name: "without factory.yaml",
      files: without(factory),
      found: [{ path: "version", file: factory }],
    },
    {
      name: "an empty factory.yaml",
      files: withFile(factory, { content: "# nada\n" }),
      found: [{ path: "version", file: factory, at: "▮# nada" }],
    },
  ],
  "invalid-yaml": [
    one([factory, "  base: main", "  base: main\n  base: x"], null, "  ▮base: x"),
    one([header, "name: tdd", "name: tdd\nname: tdd2"], null, "▮name: tdd2"),
    one([factory, "base: main", "base: &x main"], null, "base: ▮&x main"),
    one([factory, "targets:", "targets: &x"], null, "targets: ▮&x"),
    one([factory, "base: main", "base: *x"], null, "base: ▮*x"),
    one([factory, "base: main", "base: !!str main"], null, "base: ▮!!str main"),
    one([factory, "base: main", "base: !x main"], null, "base: ▮!x main"),
    one([factory, "  base: main", "  1: main"], null, "  ▮1: main"),
    one([factory, "harness: pi", "harness:pi"], null, "{ ▮harness:pi"),
    one([factory, "version: 1", "version: 1\nagents/x: {}"], null, "▮agents/x: {}"),
    one([factory, "version: 1", "# x\n%YAML 1.1\n---\nversion: 1"], null, "▮%YAML 1.1"),
    one([factory, "base: main", "base: .nan"], null, "base: ▮.nan"),
    one([factory, "base: main", "base: -.inf"], null, "base: ▮-.inf"),
    {
      name: "two refused forms in one file",
      files: changed(builder, "models: [sonnet]", "models: [&x sonnet, *x]"),
      found: [
        { path: null, file: builder, at: "models: [▮&x sonnet" },
        { path: null, file: builder, at: "&x sonnet, ▮*x]" },
      ],
    },
    ...(
      [
        [builder, "models: [sonnet]", "models: [sonnet", "skills▮: [tdd]"],
        [factory, "  base: main", '  base: "main', '▮base: "main'],
        [reviewer, "tools:", "---\ntools:", "---▮"],
        [header, "name: tdd", "name: [tdd", "description▮: Escreve"],
        [header, "name: tdd", "name: *tdd", "▮name: *tdd"],
      ] as const
    ).map(([file, from, to, at]) => {
      const { files, found } = one([file, from, to], null, at);
      return { name: `${file}: ${to}`, files, found: [{ ...found[0]!, onlyLine: true as const }] };
    }),
    {
      name: "a text that is not UTF-8",
      files: withFile(reviewer, {
        content: Buffer.from("description: x\nmodels: não\n", "latin1"),
      }),
      found: [{ path: null, file: reviewer, at: "▮models", onlyLine: true }],
    },
  ],
  "unexpected-file": [
    misplaced("agents/notes.txt"),
    misplaced("agents/more/builder.yaml"),
    misplaced("processes/standard.yml"),
    misplaced("prompts/Build.md"),
    misplaced("skills/notes.md"),
    misplaced("environments/Dockerfile"),
    misplaced("environments/Api/Dockerfile", "environments/Api"),
    misplaced("skills/old/notes.md", "skills/old"),
    misplaced("skills/tdd/a�.md"),
    misplaced("skills/tdd/link", undefined, "link"),
    misplaced("skills/tdd/vendor", undefined, "submodule"),
    misplaced("skills/tdd/../../../x"),
    misplaced("skills/tdd/./x"),
    misplaced("skills/tdd//x"),
    misplaced("skills", undefined, "link"),
    {
      name: "two at once, and nothing is read",
      files: changed(
        builder,
        "models:",
        "model:",
        withFile("agents/a", { content: "" }, misplaced("prompts/b").files),
      ),
      found: [
        { path: null, file: "agents/a" },
        { path: null, file: "prompts/b" },
      ],
    },
  ],
  "definition-too-large": [
    { name: "2.001 files", files: manyFiles(2_001), found: [{ path: null, file: null }] },
    {
      name: "20 MiB and 1 byte",
      files: inTotal(20 * mebibyte + 1),
      found: [{ path: null, file: null }],
    },
    ...[factory, builder, standard].map((file) => ({
      name: `${file} with 1 MiB and 1 byte`,
      files: sized(file, mebibyte + 1),
      found: [{ path: null, file }],
    })),
  ],
  "unknown-field": [
    one(
      [standard, "    - choose:", "    - paralel: checks\n    - choose:"],
      `${S}[1].paralel`,
      "- ▮paralel",
    ),
    one([reviewer, "[read,", "[readFiles,"], "agents/spec-reviewer.tools[0]", "[▮readFiles"),
    one(
      [
        standard,
        "    - end: published\n",
        "    - end: published\n      prompt: prompts/build.md\n",
      ],
      `${S}[3].prompt`,
      "      ▮prompt: prompts/build.md\n      outcome: complete",
    ),
    one(
      [standard, "{ type: alerts }", "{ type: alerts, optional: true }"],
      `${S}[0].result.alerts.optional`,
      "alerts, ▮optional",
    ),
    one(
      [standard, "{ type: alerts }", "{ type: txt, size: 1 }"],
      `${S}[0].result.alerts.type`,
      "type: ▮txt",
    ),
    one(
      [factory, "  base: main", "  base: main\n  repository: a/b"],
      "targetDefaults.repository",
      "▮repository: a/b",
    ),
    one(
      [factory, "sourceDefaults: {", "sourceDefaults: { target: shop,"],
      "sourceDefaults.target",
      "{ ▮target: shop, admission",
    ),
    one(
      [factory, "{ from: target }", "{ from: target, name: api }"],
      "targets.shop.environment.name",
      "target, ▮name: api",
    ),
    {
      name: "two in one block",
      files: changed(factory, "version: 1", "version: 1\ncolor: x\nsize: x"),
      found: [
        { path: "color", file: factory, at: "▮color" },
        { path: "size", file: factory, at: "▮size" },
      ],
    },
  ],
  "missing-field": [
    one([standard, "      sandbox: heavy\n", ""], `${S}[0].sandbox`, "- ▮activity: build"),
    one(
      [header, "description: Escreve o teste antes.\n", ""],
      "skills/tdd.description",
      "▮---\nname",
    ),
    {
      name: "a SKILL.md without a header",
      files: withFile(header, { content: "Escreva.\n---\nname: x\n---\n" }),
      found: [{ path: "skills/tdd.description", file: header, at: "▮Escreva." }],
    },
    {
      name: "a header that the Pi does not see, after a byte order mark",
      files: changed(header, "---\nname", "\uFEFF---\nname"),
      found: [{ path: "skills/tdd.description", file: header, at: "▮\uFEFF---" }],
    },
    {
      name: "targetDefaults without base",
      files: changed(factory, "  base: main\n", ""),
      found: [
        { path: "targets.shop.base", file: factory, at: "▮shop: { repository" },
        { path: "targets.api.base", file: factory, at: "▮api:\n" },
      ],
    },
    one(
      [reviewer, "tools: [read, bash, readTracker]\n", ""],
      "agents/spec-reviewer.tools",
      "▮description",
    ),
    one(
      [
        standard,
        "when: { value: build.change.exists, is: false }",
        "when: { value: build.change.exists }",
      ],
      `${S}[1].cases[0].when.is`,
      "▮when:",
    ),
    one(
      [standard, "show: [{ value: build.result.alerts }]", "show: [{ title: x }]"],
      `${S}[2].show[0].value`,
      "show: [{ ▮title: x }]",
    ),
    one(
      [factory, "{ from: definition, name: api }", "{ name: api }"],
      "targets.api.environment.from",
      "▮environment: { name: api }",
    ),
    one(
      [factory, "{ from: target }", "{ from: definition }"],
      "targets.shop.environment.name",
      "  ▮environment: { from: definition }",
    ),
    {
      name: "without sources",
      files: withFile(factory, {
        content: String(example[factory]!.content).replace(/sources:[^]*/, ""),
      }),
      found: [{ path: "sources", file: factory, at: "▮version" }],
    },
    one(
      [standard, "{ title: Por que nada mudou, value:", "{ value:"],
      `${S}[1].cases[0].steps[0].show[0].title`,
      "[{ ▮value: build.result.justification",
    ),
  ],
  "invalid-value": [
    {
      name: "`requiredWhen` in an activity that does not modify the Change",
      files: changed(standard, "modifiesChange: true", "modifiesChange: false"),
      found: ["title", "body", "justification"].map((name) => ({
        path: `${S}[0].result.${name}.requiredWhen`,
        file: standard,
        at: { title: "256", body: "20000", justification: "4000" }[name] + ", requiredWhen: ▮no",
      })),
    },
    one([reviewer, "[sonnet]", "[]"], "agents/spec-reviewer.models", "▮models"),
    one(
      [
        standard,
        "    - publish: pull-request\n",
        "    - publish: pull-request\n      limits: { minutes: 5 }\n",
      ],
      `${S}[2].limits.minutes`,
      "minutes: ▮5 }",
    ),
    one([header, "name: tdd", "name: test-first"], "skills/tdd.name", "name: ▮test-first"),
    one(
      [factory, "claude-login", "c".repeat(65)],
      "profiles.sonnet.credential",
      `credential: ▮${"c".repeat(65)}`,
    ),
    {
      name: "an activity of an agent with requestPreservation, without modifiesChange",
      files: unchanging,
      found: [
        {
          path: `${S}[0].agent`,
          file: standard,
          at: "agent: ▮builder",
          code: "edit-without-change",
          severity: "warning",
        },
        { path: `${S}[0].agent`, file: standard, at: "agent: ▮builder" },
      ],
    },
    one(
      [standard, "{ value: build.result.alerts }", "{ title: x, value: build.result.alerts }"],
      `${S}[2].show[0].title`,
      "title: ▮x",
    ),
  ],
  "capability-not-in-release": [
    one(
      [builder, "requestPreservation]", "requestPreservation, askQuestion]"],
      "agents/builder.tools[6]",
      ", ▮askQuestion",
    ),
    one(
      [standard, "entries:\n", "entries:\n  repair: implement\n"],
      "processes/standard.entries.repair",
      "▮repair",
    ),
    one([standard, "sandbox: heavy", "sandbox: light"], `${S}[0].sandbox`, "sandbox: ▮light"),
    one(
      [
        standard,
        "when: { value: build.change.exists, is: false }",
        "when: { all: [{ value: x }] }",
      ],
      `${S}[1].cases[0].when.all`,
      "when: { ▮all",
    ),
    one(
      [standard, "build.change.exists", "build.change.produced"],
      `${S}[1].cases[0].when.value`,
      "value: ▮build.change.produced",
    ),
    one(
      [standard, "{ type: alerts }", "{ type: alerts }\n        score: { type: integer, min: 0 }"],
      `${S}[0].result.score.type`,
      "type: ▮integer",
    ),
    one(
      [factory, 'allowedDestinations: [claude-bridge, "mcp:logs"]', "allowedDestinations: null"],
      "targets.api.allowedDestinations",
      "allowedDestinations: ▮null",
    ),
    one(
      [standard, "    - choose: has-change", `${second}    - choose: has-change`],
      `${S}[1]`,
      "- ▮activity: review",
    ),
  ],
  "reserved-credential": [
    {
      ...one(
        [factory, "logs-mcp", "logs-key"],
        "mcpServers.logs.credential",
        "credential: ▮logs-key",
      ),
      reserved: ["app-key", "logs-key"],
    },
    {
      ...one(
        [factory, "claude-login", "app-key"],
        "profiles.sonnet.credential",
        "credential: ▮app-key",
      ),
      reserved: ["app-key"],
    },
  ],
  "duplicate-name": [
    one(
      [factory, "target: api }", "target: shop }"],
      "sources.api-issues.target",
      "api-issues: { tracker: github, target: ▮shop",
    ),
    one([factory, "acme/api", "Acme/Shop"], "targets.api.repository", "repository: ▮Acme/Shop"),
    one([standard, "choose: has-change", "choose: build"], `${S}[1].choose`, "choose: ▮build"),
    one(
      [standard, "end: published", "end: nothing-to-change"],
      `${S}[3].end`,
      "    - end: ▮nothing-to-change\n      outcome: complete",
    ),
  ],
  "unknown-reference": [
    one([builder, "[tdd]", "[tdd, tdr]"], "agents/builder.skills[1]", "[tdd, ▮tdr]"),
    one([builder, "[sonnet]", "[opus]"], "agents/builder.models[0]", "[▮opus]"),
    one(
      [builder, "[spec-reviewer]", "[spec-reviewer, constructor]"],
      "agents/builder.delegates[1]",
      ", ▮constructor",
    ),
    one(
      [builder, "{ logs: [search_logs] }", "{ logs: [search_logs], metrics: [a] }"],
      "agents/builder.mcp.metrics",
      "▮metrics",
    ),
    one(
      [reviewer, "[sonnet]", "[sonnet]\nsystemPrompt: prompts/voice.md"],
      "agents/spec-reviewer.systemPrompt",
      "systemPrompt: ▮prompts/voice.md",
    ),
    one(
      [factory, "acme/api", "acme/api\n    implementation: standart"],
      "targets.api.implementation",
      "implementation: ▮standart",
    ),
    {
      name: "a default, for the target that takes it",
      files: changed(
        factory,
        "acme/api",
        "acme/api\n    implementation: standard",
        changed(factory, "implementation: standard", "implementation: standart"),
      ),
      found: [
        { path: "targets.shop.implementation", file: factory, at: "implementation: ▮standart" },
      ],
    },
    {
      name: "an environment, and the one that nobody uses then",
      files: changed(factory, "name: api }", "name: apy }"),
      found: [
        { ...unused, path: "environments/api", file: "environments/api" },
        { path: "targets.api.environment.name", file: factory, at: "name: ▮apy" },
      ],
    },
    {
      name: "a server, in an agent that another one delegates to",
      files: changed(reviewer, "[sonnet]", "[sonnet]\nmcp: { logz: [search_logs] }"),
      found: [{ path: "agents/spec-reviewer.mcp.logz", file: reviewer, at: "{ ▮logz" }],
    },
    {
      name: "a server, in an agent that delegates",
      files: changed(
        builder,
        "logs:",
        "logz:",
        changed(reviewer, "[sonnet]", "[sonnet]\nmcp: { logs: [search_logs] }"),
      ),
      found: [{ path: "agents/builder.mcp.logz", file: builder, at: "{ ▮logz" }],
    },
    one([factory, '"mcp:logs"', '"mcp:logz"'], "targets.api.allowedDestinations[1]", '▮"mcp:logz"'),
    one([factory, "target: api }", "target: apy }"], "sources.api-issues.target", "target: ▮apy"),
    {
      name: "an agent, and the one that nobody uses then",
      files: changed(standard, "agent: builder", "agent: buildr"),
      found: [
        { ...unused, path: "agents/builder", file: builder },
        { path: `${S}[0].agent`, file: standard, at: "agent: ▮buildr" },
      ],
    },
    {
      name: "a prompt, and the one that nobody uses then",
      files: changed(standard, "prompts/build.md", "prompts/built.md"),
      found: [
        { path: `${S}[0].prompt`, file: standard, at: "prompt: ▮prompts/built.md" },
        { ...unused, path: "prompts/build", file: "prompts/build.md" },
      ],
    },
    one(
      [standard, "title: build.result.title", "title: built.result.title"],
      `${S}[2].title`,
      "title: ▮built",
    ),
    one(
      [standard, "title: build.result.title", "title: build.result.constructor"],
      `${S}[2].title`,
      "title: ▮build.result.constructor",
    ),
    one(
      [standard, "value: build.result.alerts", "value: has-change.result.alerts"],
      `${S}[2].show[0].value`,
      "value: ▮has-change",
    ),
  ],
  "value-not-available": [
    {
      name: "a `choose` before the activity it cites",
      files: withFile(standard, { content: chooseFirst }),
      found: [
        { path: `${S}[0].cases[0].when.value`, file: standard, at: "value: ▮build.change.exists" },
        {
          path: `${S}[0].cases[0].steps[0].show[0].value`,
          file: standard,
          at: "value: ▮build.result.justification",
        },
      ],
    },
    {
      name: "a `publish` before the activity it cites, with a title that does not fit either",
      files: changed(
        standard,
        "maxLength: 256",
        "maxLength: 257",
        withFile(standard, { content: publishFirst }),
      ),
      found: [
        {
          code: "type-mismatch",
          path: `${S}[0].title`,
          file: standard,
          at: "title: ▮build.result.title",
        },
        { path: `${S}[0].title`, file: standard, at: "title: ▮build.result.title" },
        { path: `${S}[0].body`, file: standard, at: "body: ▮build.result.body" },
        { path: `${S}[0].show[0].value`, file: standard, at: "value: ▮build.result.alerts" },
      ],
    },
  ],
  "type-mismatch": [
    one(
      [standard, "256, requiredWhen: noPullRequest", "256, optional: true"],
      `${S}[2].title`,
      "title: ▮build",
    ),
    one(
      [standard, "256, requiredWhen: noPullRequest", "256, requiredWhen: noNewVersion"],
      `${S}[2].title`,
      "title: ▮build",
    ),
    one([standard, "maxLength: 256", "maxLength: 257"], `${S}[2].title`, "title: ▮build"),
    one([standard, "maxLength: 20000", "maxLength: 60001"], `${S}[2].body`, "body: ▮build"),
    one(
      [standard, "body: build.result.body", "body: build.result.alerts"],
      `${S}[2].body`,
      "body: ▮build",
    ),
    one(
      [standard, "title: build.result.title", "title: build.change.exists"],
      `${S}[2].title`,
      "title: ▮build",
    ),
    one(
      [standard, "value: build.result.alerts", "value: build.change.exists"],
      `${S}[2].show[0].value`,
      "[{ value: ▮build.change.exists }]",
    ),
    one([standard, "is: false", "is: 1"], `${S}[1].cases[0].when.is`, "is: ▮1"),
  ],
  "path-without-end": [
    one([standard, "    - end: published\n      outcome: complete\n", ""], S, "▮implement"),
    one(
      [
        standard,
        "    - end: published\n",
        "    - { end: first, outcome: complete }\n    - end: published\n",
      ],
      `${S}[4]`,
      "- ▮end: published",
    ),
  ],
  "invalid-delegation": [
    {
      name: "a tool of a server",
      files: changed(reviewer, "[sonnet]", "[sonnet]\nmcp: { logs: [get_trace] }"),
      found: [
        { path: "agents/builder.delegates[0]", file: builder, at: "delegates: [▮spec-reviewer]" },
      ],
    },
    one(
      [builder, "readTracker, ", ""],
      "agents/builder.delegates[0]",
      "delegates: [▮spec-reviewer]",
    ),
    one(
      [builder, "[spec-reviewer]", "[spec-reviewer, builder]"],
      "agents/builder.delegates[1]",
      ", ▮builder]",
    ),
  ],
  "missing-limit": [
    one(
      [standard, "  total: { minutes: 180, costUsd: 20 }\n", ""],
      "processes/standard.limits.total",
      "▮limits:",
    ),
    one([standard, "minutes: 180, ", ""], "processes/standard.limits.total.minutes", "▮total"),
    {
      name: "two of an activity, and none of `publish`",
      files: changed(standard, "attempts: 3, minutes: 90, costUsd: 12.5", "attempts: 3"),
      found: ["minutes", "costUsd"].map((limit) => ({
        path: `${S}[0].limits.${limit}`,
        file: standard,
        at: "- ▮activity: build",
      })),
    },
    {
      name: "one that two steps take",
      files: changed(standard, "attempts: 3, ", ""),
      found: [
        { path: `${S}[0].limits.attempts`, file: standard, at: "- ▮activity: build" },
        { path: `${S}[2].limits.attempts`, file: standard, at: "- ▮publish: pull-request" },
      ],
    },
  ],
  "too-many-selected": [
    one(
      [
        standard,
        "show: [{ title: Por que nada mudou, value: build.result.justification }]",
        `show: [${Array.from({ length: 6 }, () => "{ value: build.result.alerts }").join(", ")}]`,
      ],
      `${S}[1].cases[0].steps[0].show`,
      "▮show: [{ value: build.result.alerts }, ",
    ),
  ],
  "unused-component": [
    warned(
      [
        factory,
        "mcpServers:",
        "  old: { harness: pi, provider: x, model: x, reasoning: x, credential: x }\nmcpServers:",
      ],
      "profiles.old",
      "▮old",
    ),
    ...(
      [
        ["prompts/old.md", "prompts/old", "x"],
        ["skills/old/SKILL.md", "skills/old", "---\ndescription: x\n---\n"],
        ["environments/old/Dockerfile", "environments/old", "x"],
        ["agents/old.yaml", "agents/old", "description: x\nmodels: [sonnet]\ntools: [read]\n"],
        ["processes/old.yaml", "processes/old", report.replace("writer", "spec-reviewer")],
      ] as const
    ).map(([path, component, content]) => ({
      name: component,
      files: withFile(path, { content }),
      found: [
        {
          ...warning,
          path: component,
          file: /^(skills|environments)/.test(path) ? component : path,
        },
      ],
    })),
    {
      name: "a server that a target allows, and no agent uses",
      files: changed(builder, "mcp: { logs: [search_logs] }\n", ""),
      found: [{ ...warning, path: "mcpServers.logs", file: factory, at: "▮logs: {" }],
    },
  ],
  "edit-without-change": [reportOf("edit"), reportOf("write")],
  "activity-limit-above-total": [
    warned(
      [standard, "minutes: 90", "minutes: 200"],
      "processes/standard.limits.activity.minutes",
      "minutes: ▮200",
    ),
    warned(
      [standard, "costUsd: 12.5", "costUsd: 20.01"],
      "processes/standard.limits.activity.costUsd",
      "costUsd: ▮20.01",
    ),
    warned(
      [standard, "sandbox: heavy", "sandbox: heavy\n      limits: { minutes: 181 }"],
      `${S}[0].limits.minutes`,
      "minutes: ▮181",
    ),
  ],
} satisfies Record<Exclude<DiagnosticCode, Elsewhere>, readonly [Example, ...Example[]]>;

test.each([
  { name: "the example", files: example },
  { name: "2.000 files", files: manyFiles(2_000) },
  { name: "20 MiB", files: inTotal(20 * mebibyte) },
  { name: "1 MiB of YAML", files: sized(builder, mebibyte) },
  { name: "dots in a name", files: withFile("skills/tdd/.hidden/a..b", { content: "" }) },
  {
    name: "more than 1 MiB of a skill",
    files: withFile("skills/tdd/data", { content: "", size: 2 * mebibyte }),
  },
  {
    name: "what is out of the folders",
    files: withFile("docs/a.yaml", { content: "[", size: 30 * mebibyte, kind: "link" }),
  },
  {
    name: "a header with CRLF, an alias and a tag",
    files: withFile(header, {
      content: "---\r\nname: &x tdd\r\ndescription: !!str a\r\nother: *x\r\n1: .nan\r\n---\r\n",
    }),
  },
  {
    name: "a body, a `show` and an activity as big as they may be",
    files: changed(
      standard,
      "maxLength: 20000",
      "maxLength: 60000",
      changed(
        standard,
        "show: [{ value: build.result.alerts }]",
        `show: [${Array.from({ length: 5 }, () => "{ value: build.result.alerts }").join(", ")}]`,
        changed(standard, "minutes: 90", "minutes: 180"),
      ),
    ),
  },
])("no diagnostic, not even a warning: $name", ({ files }) => {
  expect(diagnosticsOf(files)).toEqual([]);
});

test("by file, line and code, and what has no file at the end", () => {
  const inLines = changed(factory, "{ repository: acme/shop }", "{ repo: acme/shop }");
  const files = changed(
    factory,
    "admissionLabel: ready-for-agent",
    'color: x, admissionLabel: ""',
    inLines,
  );
  const all = changed(
    builder,
    "bash",
    "bosh",
    changed(factory, "harness: pi", "harness: x", files),
  );
  expect(diagnosticsOf(all).map(({ file, line, code }) => [file, line, code])).toEqual([
    [builder, 4, "unknown-field"],
    [factory, 3, "invalid-value"],
    [factory, 11, "missing-field"],
    [factory, 11, "unknown-field"],
    [factory, 16, "invalid-value"],
    [factory, 16, "invalid-value"],
    [factory, 16, "unknown-field"],
  ]);

  const list = {
    ...manyFiles(2_001),
    ...sized(factory, mebibyte + 1),
    "agents/x": { content: "" },
  };
  expect(diagnosticsOf({ ...manyFiles(2_001), ...list }).map(({ file }) => file)).toEqual([
    "agents/x",
    factory,
    null,
  ]);
});

for (const [code, rows] of Object.entries(examples)) {
  test.each<Example>(rows)(`${code}: $name`, ({ files, found, reserved }) => {
    const diagnostics = diagnosticsOf(files, undefined, reserved);

    expect(diagnostics.map(withoutTexts)).toEqual(
      found.map((expected) => expectedIn(files, code as DiagnosticCode, expected)),
    );
    for (const { message, fix } of diagnostics) {
      expect(message).not.toBe("");
      expect(fix).not.toBe("");
    }
  });
}
