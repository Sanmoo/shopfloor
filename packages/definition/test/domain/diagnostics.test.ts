import { expect, test } from "vitest";
import type { DiagnosticCode } from "../../src/api/types.ts";
import { type Expected, diagnosticsOf, expectedIn, withoutTexts } from "./diagnostics.ts";
import { changed, example, type ExampleFiles, withFile, without } from "./example.ts";

type Example = {
  readonly name: string;
  readonly files: ExampleFiles;
  readonly found: readonly Expected[];
};

/** The codes that no example here gives. */
type Elsewhere =
  // Of the application, when the source or a kept copy could not be read.
  | "not-read"
  // Of the rules between files, which do not exist yet.
  | "reserved-credential"
  | "duplicate-name"
  | "unknown-reference"
  | "value-not-available"
  | "type-mismatch"
  | "path-without-end"
  | "invalid-delegation"
  | "missing-limit"
  | "too-many-selected"
  | "unused-component"
  | "edit-without-change"
  | "activity-limit-above-total"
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
  test.each<Example>(rows)(`${code}: $name`, ({ files, found }) => {
    const diagnostics = diagnosticsOf(files);

    expect(diagnostics.map(withoutTexts)).toEqual(
      found.map((expected) => expectedIn(files, code as DiagnosticCode, expected)),
    );
    for (const { message, fix } of diagnostics) {
      expect(message).not.toBe("");
      expect(fix).not.toBe("");
    }
  });
}
