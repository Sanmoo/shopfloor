import { expect, test } from "vitest";
import { futureCapabilities } from "../../src/domain/capabilities.ts";
import { diagnosticsOf, formDiagnosticsOf } from "./diagnostics.ts";
import { changed, example, type ExampleFiles, withFile } from "./example.ts";

const factory = "factory.yaml";
const builder = "agents/builder.yaml";
const reviewer = "agents/spec-reviewer.yaml";
const standard = "processes/standard.yaml";
const S = "processes/standard.entries.implement";

const found = (files: ExampleFiles, table = futureCapabilities) =>
  diagnosticsOf(files, table).map(({ code, path }) => [code, path]);

/** The example with another entry. */
const entry = (...steps: readonly string[]) =>
  withFile(standard, {
    content: `${String(example[standard]!.content).split("implement:")[0]}implement: [${steps.join(", ")}]\n`,
  });
const activity = (name: string, agent = "spec-reviewer", more = "") =>
  `{ activity: ${name}, agent: ${agent}, prompt: prompts/build.md, sandbox: heavy, ${more}result: { text: { type: text, maxLength: 9 } } }`;
const build = activity("build", "builder", "modifiesChange: true, ");
const choose = (name: string, inCase: readonly string[], otherwise: readonly string[]) =>
  `{ choose: ${name}, cases: [{ when: { value: build.change.exists, is: true }, steps: [${inCase.join(", ")}] }], otherwise: { steps: [${otherwise.join(", ")}] } }`;
const end = (name: string, activityShown = "build") =>
  `{ end: ${name}, outcome: complete, show: [{ title: x, value: ${activityShown}.result.text }] }`;

// The stage in which an entry may have more than one activity.
const { "path.activity[1]": _second, ...laterTable } = futureCapabilities;

test("after a `choose`, only the cases that did not end count", () => {
  const oneEnds = entry(build, choose("a", [end("b")], [activity("review")]), end("c", "review"));
  const noneEnds = entry(build, choose("a", [], [activity("review")]), end("c", "review"));

  expect(found(oneEnds, laterTable)).toEqual([]);
  expect(found(noneEnds, laterTable)).toEqual([["value-not-available", `${S}[2].show[0].value`]]);
});

test("what runs in every case is certain after it", () => {
  const inBoth = choose("a", [activity("review")], [choose("b", [activity("other")], [end("c")])]);
  const files = entry(build, inBoth, end("d"));

  expect(found(files, laterTable)).toEqual([]);
});

test("when every case ends, what comes after the `choose` never runs", () => {
  const files = entry(
    build,
    choose("a", [end("b")], [end("c")]),
    choose("d", [activity("review")], []),
    end("e", "review"),
  );

  expect(found(files)).toEqual([
    ["path-without-end", `${S}[2]`],
    ["path-without-end", `${S}[3]`],
  ]);
});

test("a case may go on after its list, and the entry may not", () => {
  expect(found(entry(build, choose("a", [end("b")], [])))).toEqual([["path-without-end", S]]);
  expect(found(entry())).toEqual([
    ["unused-component", "agents/builder"],
    ["path-without-end", S],
    ["unused-component", "prompts/build"],
  ]);
});

test("a second activity is refused if another one ran in some path, and what is inside it is not judged", () => {
  const files = entry(choose("a", [build], []), activity("build", "nobody"), end("b"));

  expect(found(files)).toEqual([
    ["capability-not-in-release", `${S}[1]`],
    ["value-not-available", `${S}[0].cases[0].when.value`],
  ]);
});

test("two activities, one in each path, are not a second one", () => {
  const files = entry(choose("a", [build], [activity("review")]), end("b"));

  expect(found(files).filter(([code]) => code === "capability-not-in-release")).toEqual([]);
});

test("only an activity that modifies the Change has its fact", () => {
  const files = entry(build, choose("a", [], []), end("b"));

  expect(found(changed(standard, "modifiesChange: true, ", "", files))).toContainEqual([
    "unknown-reference",
    `${S}[1].cases[0].when.value`,
  ]);
});

test("a limit of the process above the total is one warning, no matter how many steps take it", () => {
  const files = entry(
    build,
    activity("review"),
    activity("own", "spec-reviewer", "limits: { minutes: 1 }, "),
    end("a"),
  );
  const above = changed(standard, "minutes: 90", "minutes: 200", files);

  expect(found(above, laterTable)).toEqual([
    ["activity-limit-above-total", "processes/standard.limits.activity.minutes"],
  ]);
});

test.each([
  { name: "an agent", files: changed(builder, "bash", "bosh") },
  { name: "an agent that another one delegates to", files: changed(reviewer, "bash", "bosh") },
  { name: "a profile", files: changed(factory, "harness: pi", "harness: x") },
  {
    name: "every profile",
    files: changed(factory, "profiles:\n  sonnet: {", "profiles:\n  - {"),
  },
  { name: "a server", files: changed(factory, "https://mcp.logs", "ftp://mcp.logs") },
  { name: "a target", files: changed(factory, "acme/shop }", "acme }") },
  { name: "a process", files: withFile(standard, { content: "[" }) },
  { name: "a skill", files: withFile("skills/tdd/SKILL.md", { content: "" }) },
])("to cite what is broken is not one error more: $name", ({ files }) => {
  expect(diagnosticsOf(files)).toEqual(formDiagnosticsOf(files));
  expect(diagnosticsOf(files)).toHaveLength(1);
});

test("an error in one file and another between files come together, each one with its line", () => {
  const files = changed(
    factory,
    "acme/api",
    "acme/api\n    implementation: standart",
    changed(builder, "bash", "bosh"),
  );

  expect(diagnosticsOf(files)).toMatchObject([
    { code: "unknown-field", path: "agents/builder.tools[1]", file: builder, line: 4 },
    { code: "unknown-reference", path: "targets.api.implementation", file: factory, line: 14 },
  ]);
});

test("a pair that does not match is one error, with every reason", () => {
  const files = changed(
    reviewer,
    "[sonnet]",
    "[sonnet]\nmcp: { logs: [get_trace], constructor: [x] }\ndelegates: [builder]",
    changed(
      builder,
      "readTracker, ",
      "",
      changed(
        factory,
        "mcpServers:",
        'mcpServers:\n  constructor: { url: "https://x.example", credential: x }',
      ),
    ),
  );
  const [ofBuilder] = diagnosticsOf(files);

  expect(ofBuilder).toMatchObject({
    code: "invalid-delegation",
    path: "agents/builder.delegates[0]",
  });
  for (const reason of ["`readTracker`", "`get_trace`", "`constructor`", "também delega"]) {
    expect(ofBuilder!.message).toContain(reason);
  }
});
