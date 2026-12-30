import { assert, describe, expect, test } from "vitest";
import { type Comparable, changesBetween } from "../../src/domain/changes.ts";
import { read } from "./diagnostics.ts";
import { changed, example, type ExampleFiles, withFile, without } from "./example.ts";

const factory = "factory.yaml";
const builder = "agents/builder.yaml";
const standard = "processes/standard.yaml";

function versionOf(files: ExampleFiles): Comparable {
  const { content, diagnostics } = read(files);
  assert(content && diagnostics.length === 0);
  const list = Object.entries(files).map(([path, { content: digest, kind }]) => ({
    path,
    digest: String(digest),
    isExecutable: kind === "executable",
  }));
  return { content, files: list };
}

/** What changes from the example to `files`: `+` enters, `-` leaves, `~` is another. `!`: it reaches what already runs. */
const changesIn = (files: ExampleFiles) =>
  changesBetween(versionOf(example), versionOf(files)).map((change) => {
    const sign = { added: "+", removed: "-", changed: "~" }[change.change];
    const values = [change.before, change.after].filter((value) => value !== null).join(" → ");
    return `${sign} ${change.path} ${values}${change.reachesRunning ? " !" : ""}`.trimEnd();
  });

const api = 'allowedDestinations: [claude-bridge, "mcp:logs"]';

test("the same text changes nothing, and neither does a comment", () => {
  expect(changesIn(changed(factory, "version: 1", "version: 1 # the first"))).toEqual([]);
});

test.each<{ what: string; files: ExampleFiles; expected: readonly string[] }>([
  {
    what: "a value that is another",
    files: changed(factory, "repository: acme/shop", "repository: acme/store"),
    expected: ['~ targets.shop.repository "acme/shop" → "acme/store"'],
  },
  {
    what: "an item more, and one less",
    files: changed(
      builder,
      "write, readTracker, requestPreservation",
      "write",
      changed("agents/spec-reviewer.yaml", "readTracker", "readTracker, edit"),
    ),
    expected: [
      '+ agents.spec-reviewer.tools[3] "edit"',
      '- agents.builder.tools[4] "readTracker"',
      '- agents.builder.tools[5] "requestPreservation"',
    ],
  },
  {
    what: "a step in the middle, which moves the next ones",
    files: changed(
      standard,
      "    - publish: pull-request",
      "    - end: early\n      outcome: complete\n    - publish: pull-request",
    ),
    expected: expect.arrayContaining([
      '~ processes.standard.entries.implement[2].kind "publish" → "end"',
      '~ processes.standard.entries.implement[3].kind "end" → "publish"',
      '+ processes.standard.entries.implement[4].kind "end"',
    ]) as string[],
  },
  {
    what: "an empty list, which is not the same as none",
    files: changed(factory, "shop: { repository", "shop: { allowedDestinations: [], repository"),
    expected: ["+ targets.shop.allowedDestinations [] !"],
  },
  {
    what: "a default, in every target that takes it",
    files: changed(factory, "base: main", "base: trunk"),
    expected: ['~ targets.shop.base "main" → "trunk"', '~ targets.api.base "main" → "trunk"'],
  },
  {
    what: "files: another content, another mode, one more and one less",
    files: withFile(
      "skills/tdd/scripts/run.sh",
      { content: "npm test\n" },
      withFile(
        "prompts/build.md",
        { content: "Faça.\n" },
        {
          ...without("environments/api/Dockerfile"),
          "skills/tdd/notes.md": { content: "x" },
        },
      ),
    ),
    expected: [
      "~ prompts/build.md",
      "~ skills/tdd/scripts/run.sh",
      "+ skills/tdd/notes.md",
      "- environments/api/Dockerfile",
    ],
  },
])("$what", ({ files, expected }) => {
  expect(changesIn(files)).toEqual(expected);
});

describe("what reaches the Works that already run", () => {
  test.each([
    {
      what: "a profile",
      files: changed(factory, "reasoning: high", "reasoning: low"),
      expected: ['~ profiles.sonnet.reasoning "high" → "low" !'],
    },
    {
      what: "the queue of an agent",
      files: changed(builder, "[sonnet]", "[opus]"),
      expected: ['~ agents.builder.models[0] "sonnet" → "opus" !'],
    },
    {
      what: "where the data may go",
      files: changed(factory, api, "allowedDestinations: [claude-bridge]"),
      expected: ['- targets.api.allowedDestinations[1] "mcp:logs" !'],
    },
    {
      what: "the permission to change workflows",
      files: changed(factory, "shop: { repository", "shop: { changesWorkflows: true, repository"),
      expected: ["~ targets.shop.changesWorkflows false → true !"],
    },
  ])("$what", ({ files, expected }) => {
    expect(changesIn(files)).toEqual(expected);
  });

  test("of an agent that leaves, only its queue", () => {
    const changes = changesIn(without("agents/spec-reviewer.yaml"));
    expect(changes.filter((change) => change.endsWith("!"))).toEqual([
      '- agents.spec-reviewer.models[0] "sonnet" !',
    ]);
    expect(changes).toHaveLength(8);
  });
});
