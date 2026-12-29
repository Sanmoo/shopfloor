import { expect, test, vi } from "vitest";
import type { Agent, Definition, Finding } from "../../src/api/types.ts";
import { formDiagnosticsOf, read } from "./diagnostics.ts";
import { changed, example, type ExampleFiles, withFile, without } from "./example.ts";

const factory = "factory.yaml";
const reviewer = "agents/spec-reviewer.yaml";
const standard = "processes/standard.yaml";
const header = "skills/tdd/SKILL.md";

const found = (files: ExampleFiles) =>
  formDiagnosticsOf(files).map(({ code, path }) => [code, path]);

// A version that was bound never shows the queue it declared.
type Lacks<Type, Key extends string> = Key extends keyof Type ? never : true;
const queuesAreElsewhere: [Lacks<Agent, "models">, Lacks<Definition, "profiles">] = [true, true];

test("the example is read with every default, and the queues are out of the contract", () => {
  const { content } = read(example);

  expect(queuesAreElsewhere).toEqual([true, true]);
  expect(content).toEqual({
    profiles: {
      sonnet: {
        name: "sonnet",
        harness: "pi",
        provider: "claude-bridge",
        model: "claude-sonnet-5-6",
        reasoning: "high",
        credential: "claude-login",
      },
    },
    mcpServers: { logs: { url: "https://mcp.logs.example/mcp", credential: "logs-mcp" } },
    targets: {
      shop: {
        repository: "acme/shop",
        base: "main",
        implementation: "standard",
        environment: { from: "target" },
        branchPrefix: "factory/",
        openPullRequestAs: "draft",
        allowedDestinations: null,
        changesWorkflows: false,
      },
      api: {
        repository: "acme/api",
        base: "main",
        implementation: "standard",
        environment: { from: "definition", name: "api" },
        branchPrefix: "factory/",
        openPullRequestAs: "draft",
        allowedDestinations: ["claude-bridge", "mcp:logs"],
        changesWorkflows: false,
      },
    },
    sources: {
      "shop-issues": { tracker: "github", target: "shop", admissionLabel: "ready-for-agent" },
      "api-issues": { tracker: "github", target: "api", admissionLabel: "ready-for-agent" },
    },
    agents: {
      builder: {
        description: "Implementa o Ticket.",
        models: ["sonnet"],
        skills: ["tdd"],
        tools: ["read", "bash", "edit", "write", "readTracker", "requestPreservation"],
        mcp: { logs: ["search_logs"] },
        delegates: ["spec-reviewer"],
        systemPrompt: null,
      },
      "spec-reviewer": {
        description: "Confere a Mudança contra o Ticket.",
        models: ["sonnet"],
        skills: [],
        tools: ["read", "bash", "readTracker"],
        mcp: {},
        delegates: [],
        systemPrompt: null,
      },
    },
    processes: {
      standard: {
        description: "Uma atividade, com a revisão feita pelo próprio agente.",
        limits: {
          total: { minutes: 180, costMicroUsd: 20_000_000 },
          activity: { attempts: 3, minutes: 90, costMicroUsd: 12_500_000 },
        },
        entries: {
          implement: [
            {
              kind: "agent",
              name: "build",
              agent: "builder",
              prompt: "build",
              sandbox: "heavy",
              modifiesChange: true,
              limits: {},
              result: {
                title: { type: "text", maxLength: 256, presence: "noPullRequest" },
                body: { type: "text", maxLength: 20_000, presence: "noPullRequest" },
                justification: { type: "text", maxLength: 4_000, presence: "noNewVersion" },
                alerts: { type: "alerts", presence: "required" },
              },
            },
            {
              kind: "choose",
              name: "has-change",
              cases: [
                {
                  when: {
                    kind: "is",
                    value: { from: "change", step: "build", fact: "exists" },
                    expected: false,
                  },
                  steps: [
                    {
                      kind: "end",
                      name: "nothing-to-change",
                      outcome: "needsIntervention",
                      show: [
                        {
                          title: "Por que nada mudou",
                          value: { from: "result", step: "build", field: "justification" },
                        },
                      ],
                    },
                  ],
                },
              ],
              otherwise: { steps: [] },
            },
            {
              kind: "publish",
              title: { from: "result", step: "build", field: "title" },
              body: { from: "result", step: "build", field: "body" },
              show: [{ title: null, value: { from: "result", step: "build", field: "alerts" } }],
              limits: {},
            },
            { kind: "end", name: "published", outcome: "complete", show: [] },
          ],
        },
      },
    },
    prompts: { build: "Implemente o Ticket.\n" },
    skills: ["tdd"],
    environments: ["api"],
    broken: new Set(),
  });
});

test("what is optional and was written", () => {
  const files = withFile(standard, {
    content: `description: Só um relatório.
entries:
  implement:
    - activity: report
      agent: builder
      prompt: prompts/build.md
      sandbox: heavy
      limits: { attempts: 1, minutes: 5, costUsd: 0.29 }
      result:
        text: { type: text, maxLength: 9 }
        note: { type: text, maxLength: 9, optional: true }
`,
  });
  const { content } = read(
    changed(reviewer, "models:", "systemPrompt: prompts/build.md\nmodels:", files),
  );

  expect(content?.agents["spec-reviewer"]?.systemPrompt).toBe("build");
  expect(content?.processes["standard"]).toMatchObject({
    limits: { total: {}, activity: {} },
    entries: {
      implement: [
        {
          modifiesChange: false,
          limits: { attempts: 1, minutes: 5, costMicroUsd: 290_000 },
          result: { text: { presence: "required" }, note: { presence: "optional" } },
        },
      ],
    },
  });
});

/** What is broken, and that it is in no list. */
const brokenIn = (files: ExampleFiles) => [...(read(files).content?.broken ?? [])];

test.each<{ name: string; files: ExampleFiles; broken: string[] }>([
  {
    name: "an agent",
    files: changed(reviewer, "bash", "bosh"),
    broken: ["agents/spec-reviewer"],
  },
  {
    name: "a file that is not YAML",
    files: withFile(standard, { content: "[" }),
    broken: ["processes/standard"],
  },
  { name: "a skill", files: withFile(header, { content: "" }), broken: ["skills/tdd"] },
  {
    name: "a header that is not YAML",
    files: withFile(header, { content: "---\n[\n---\n" }),
    broken: ["skills/tdd"],
  },
  {
    name: "a profile",
    files: changed(factory, "harness: pi", "harness: x"),
    broken: ["profiles.sonnet"],
  },
  {
    name: "a profile of the future",
    files: changed(factory, "claude-bridge, model", "openai, model"),
    broken: ["profiles.sonnet"],
  },
  {
    name: "a server with a wrong name",
    files: changed(factory, "  logs:", "  Logs:"),
    broken: ["mcpServers.Logs"],
  },
  {
    name: "a target of the future",
    files: changed(factory, "acme/shop }", "acme/shop, retro: x }"),
    broken: ["targets.shop"],
  },
  {
    name: "a default that a target takes",
    files: changed(factory, "from: target", "from: x"),
    broken: ["targets.shop"],
  },
  {
    name: "a default that no target takes",
    files: changed(factory, "  base: main", "  base: main\n  x: 1"),
    broken: ["targetDefaults"],
  },
  {
    name: "a default of the future",
    files: changed(factory, "sourceDefaults: {", "sourceDefaults: { triage: x,"),
    broken: ["sourceDefaults"],
  },
  {
    name: "all the defaults",
    files: changed(
      factory,
      "sourceDefaults: { admissionLabel: ready-for-agent }",
      "sourceDefaults: x",
    ),
    broken: ["", "sources.shop-issues", "sources.api-issues"],
  },
  {
    name: "a whole list",
    files: changed(factory, "profiles:\n  sonnet: {", "profiles:\n  - {"),
    broken: ["", "profiles"],
  },
  {
    name: "a target that is not a block",
    files: changed(factory, "{ repository: acme/shop }", "x"),
    broken: ["targets.shop"],
  },
  {
    name: "the rest of the `factory.yaml`",
    files: changed(factory, "version: 1", "version: 1\nx: 1"),
    broken: [""],
  },
])("a component with an error is broken, and not among the others: $name", ({ files, broken }) => {
  const { content } = read(files);

  expect(brokenIn(files).toSorted()).toEqual(broken.toSorted());
  expect(formDiagnosticsOf(files)).toHaveLength(1);
  const { broken: _broken, prompts: _prompts, environments: _environments, ...lists } = content!;
  const sound = Object.entries(lists).flatMap(([list, items]) =>
    (Array.isArray(items) ? items : Object.keys(items)).flatMap((name) => [
      `${list}.${name}`,
      `${list}/${name}`,
    ]),
  );
  expect(sound.filter((path) => broken.includes(path))).toEqual([]);
});

test("without a `factory.yaml` that can be read, there is no content", () => {
  expect(read(without(factory)).content).toBeNull();
  expect(read(changed(factory, "version: 1", "version: 2")).content).toBeNull();
  expect(read(withFile(factory, { content: "[" })).content).toBeNull();
});

test("a target without a default that is wrong does not have its error", () => {
  const files = changed(factory, "implementation: standard", "implementation: Standard");
  const own = changed(factory, "acme/shop }", "acme/shop, implementation: a }", files);
  const both = changed(factory, "acme/api\n", "acme/api\n    implementation: a\n", own);

  expect(found(files)).toEqual([
    ["invalid-value", "targets.shop.implementation"],
    ["invalid-value", "targets.api.implementation"],
  ]);
  expect(found(own)).toEqual([["invalid-value", "targets.api.implementation"]]);
  expect(found(both)).toEqual([["invalid-value", "targetDefaults.implementation"]]);
});

const mark = `ghp_${"x".repeat(200)}`;

test.each([
  { name: "a credential", files: changed(factory, "claude-login", mark) },
  {
    name: "a credential without the space before it",
    files: changed(factory, "credential: claude-login", `credential:${mark}`),
  },
  { name: "a url", files: changed(factory, "https://mcp.logs", `https://${mark}@mcp.logs`) },
  { name: "a broken line", files: changed(factory, "claude-login }", `"${mark} }`) },
  {
    name: "a repeated key",
    files: changed(factory, "  base: main", `  base: main\n  base: ${mark}`),
  },
  { name: "an anchor", files: changed(factory, "base: main", `base: &${mark} main`) },
  { name: "a header", files: changed(header, "name: tdd", `name: ${mark}`) },
  { name: "a tool", files: changed(reviewer, "bash", mark) },
  { name: "a reference", files: changed(standard, "build.result.title", `${mark}.result`) },
])("a value that was refused is shown nowhere: $name", ({ files }) => {
  const diagnostics = formDiagnosticsOf(files);

  expect(diagnostics).toHaveLength(1);
  expect(JSON.stringify(diagnostics)).not.toContain(mark);
});

test("the text of a header does not go to the stderr", () => {
  const warned = vi.spyOn(process, "emitWarning");
  expect(found(changed(header, "name: tdd", `name: tdd\n? [${mark}]\n: x`))).toEqual([]);
  expect(warned).not.toHaveBeenCalled();
  warned.mockRestore();
});

test("what someone else found in the content has its place", () => {
  const { locate } = read(example);
  const place = (path: string | null) => {
    const finding: Finding = {
      severity: "warning",
      code: "not-read",
      path,
      message: "x",
      fix: "x",
      affected: ["W1"],
    };
    const { file, line, column, ...rest } = locate(finding);
    expect(rest).toEqual(finding);
    return [file, line, column];
  };

  expect(place(null)).toEqual([null, null, null]);
  expect(place("targets.shop")).toEqual([factory, 11, 3]);
  expect(place("targets.shop.base")).toEqual([factory, 7, 9]);
  expect(place("targets.shop.environment")).toEqual([factory, 9, 3]);
  expect(place("targets.api.environment")).toEqual([factory, 14, 5]);
  expect(place("agents/builder.models[0]")).toEqual(["agents/builder.yaml", 2, 10]);
  expect(place("processes/standard.limits.activity.minutes")).toEqual([standard, 4, 37]);
  expect(place("processes/standard.entries.implement")).toEqual([standard, 6, 3]);
  expect(place("processes/standard.entries.implement[1]")).toEqual([standard, 17, 7]);
  expect(place("prompts/build")).toEqual(["prompts/build.md", null, null]);
  expect(place("skills/tdd")).toEqual(["skills/tdd", null, null]);
  expect(place("environments/api")).toEqual(["environments/api", null, null]);
  expect(place("agents/builder")).toEqual(["agents/builder.yaml", null, null]);
});
