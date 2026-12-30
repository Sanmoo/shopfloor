import { expect, test } from "vitest";
import { type Advance, advance } from "../../src/domain/advance.ts";
import type {
  AcceptedResult,
  AgentStep,
  ChooseStep,
  Condition,
  Decision,
  EndStep,
  Process,
  PublishStep,
  Step,
} from "../../src/domain/process.ts";

const build: AgentStep = {
  kind: "agent",
  name: "build",
  agent: "builder",
  prompt: "build",
  sandbox: "heavy",
  modifiesChange: true,
  limits: { attempts: 3, minutes: 240, costMicroUsd: 25_000_000 },
  result: { title: { type: "text", maxLength: 256, presence: "noPullRequest" } },
};
const publish: PublishStep = {
  kind: "publish",
  title: { from: "result", step: "build", field: "title" },
  body: { from: "result", step: "build", field: "body" },
  show: [],
  limits: { attempts: 3 },
};
const end = (name: string): EndStep => ({ kind: "end", name, outcome: "complete", show: [] });
const published = end("published");
const unchanged = end("unchanged");

const changeExists = (expected: boolean): Condition => ({
  kind: "is",
  value: { from: "change", step: "build", fact: "exists" },
  expected,
});
const choose = (
  cases: readonly (readonly [Condition, readonly Step[]])[],
  otherwise: readonly Step[],
): ChooseStep => ({
  kind: "choose",
  name: "next",
  cases: cases.map(([when, steps]) => ({ when, steps })),
  otherwise: { steps: otherwise },
});

const processOf = (steps: readonly Step[]): Process => ({
  description: "Um processo.",
  limits: { minutes: 480, costMicroUsd: 40_000_000 },
  entries: { implement: steps },
});
type Results = Readonly<Record<string, AcceptedResult>>;
const advanceOver = (
  steps: readonly Step[],
  results: Results,
  decisions: readonly Decision[] = [],
) =>
  advance(processOf(steps), "implement", {
    results: new Map(Object.entries(results)),
    decisions: new Map(decisions.map((decision) => [decision.position, decision])),
  });

const changed = { change: { exists: true } };
const notChanged = { change: { exists: false } };
const noChange = { change: null };

test.each<[string, readonly Step[], Results, readonly Decision[], Partial<Advance>]>([
  [
    "a list stops at its first activity",
    [build, publish, published],
    {},
    [],
    { due: [{ position: "0", step: build }] },
  ],
  [
    "an activity with a result is not due, and `publish` is due like any other",
    [build, publish, published],
    { "0": changed },
    [],
    { due: [{ position: "1", step: publish }] },
  ],
  [
    "an end is reached after what comes before it",
    [build, publish, published],
    { "0": changed, "1": noChange },
    [],
    { end: { position: "2", step: published } },
  ],
  [
    "the case that holds",
    [build, choose([[changeExists(true), [publish]]], [unchanged]), published],
    { "0": changed },
    [],
    {
      due: [{ position: "1/c0/0", step: publish }],
      decisions: [{ position: "1", case: 0 }],
    },
  ],
  [
    "the second case, when the first does not hold",
    [
      build,
      choose(
        [
          [changeExists(false), [unchanged]],
          [changeExists(true), [publish]],
        ],
        [],
      ),
      published,
    ],
    { "0": changed },
    [],
    {
      due: [{ position: "1/c1/0", step: publish }],
      decisions: [{ position: "1", case: 1 }],
    },
  ],
  [
    "the first of two cases that hold",
    [
      build,
      choose(
        [
          [changeExists(true), [publish]],
          [changeExists(true), [unchanged]],
        ],
        [],
      ),
      published,
    ],
    { "0": changed },
    [],
    {
      due: [{ position: "1/c0/0", step: publish }],
      decisions: [{ position: "1", case: 0 }],
    },
  ],
  [
    "`otherwise`, when no case holds",
    [build, choose([[changeExists(false), [unchanged]]], [publish, published])],
    { "0": changed },
    [],
    {
      due: [{ position: "1/otherwise/0", step: publish }],
      decisions: [{ position: "1", case: "otherwise" }],
    },
  ],
  [
    "a list inside a `choose`, already decided",
    [build, choose([[changeExists(false), [unchanged]]], [publish, published])],
    { "0": changed, "1/otherwise/0": noChange },
    [{ position: "1", case: "otherwise" }],
    { end: { position: "1/otherwise/1", step: published } },
  ],
  [
    "an end inside a `choose` ends the whole process",
    [build, choose([[changeExists(false), [unchanged]]], []), publish, published],
    { "0": notChanged },
    [],
    {
      end: { position: "1/c0/0", step: unchanged },
      decisions: [{ position: "1", case: 0 }],
    },
  ],
  [
    "after the steps of a case, what follows the `choose`",
    [build, choose([[changeExists(true), [publish]]], [unchanged]), published],
    { "0": changed, "1/c0/0": noChange },
    [{ position: "1", case: 0 }],
    { end: { position: "2", step: published } },
  ],
  [
    "a case without steps",
    [build, choose([[changeExists(true), []]], [unchanged]), publish, published],
    { "0": changed },
    [],
    {
      due: [{ position: "2", step: publish }],
      decisions: [{ position: "1", case: 0 }],
    },
  ],
  [
    "a `choose` inside another",
    [
      build,
      choose(
        [[changeExists(false), [unchanged]]],
        [choose([[changeExists(true), [publish, published]]], [])],
      ),
    ],
    { "0": changed },
    [],
    {
      due: [{ position: "1/otherwise/0/c0/0", step: publish }],
      decisions: [
        { position: "1", case: "otherwise" },
        { position: "1/otherwise/0", case: 0 },
      ],
    },
  ],
  [
    "a `choose`, another one and an end, at once",
    [
      build,
      choose([[changeExists(true), []]], [unchanged]),
      choose([[changeExists(false), [unchanged]]], []),
      published,
    ],
    { "0": changed },
    [],
    {
      end: { position: "3", step: published },
      decisions: [
        { position: "1", case: 0 },
        { position: "2", case: "otherwise" },
      ],
    },
  ],
  [
    "a recorded decision, also against its condition",
    [build, choose([[changeExists(false), [unchanged]]], [publish, published])],
    { "0": changed },
    [{ position: "1", case: 0 }],
    { end: { position: "1/c0/0", step: unchanged } },
  ],
])("what comes next: %s", (_name, steps, results, decisions, expected) => {
  expect(advanceOver(steps, results, decisions)).toEqual({
    due: [],
    decisions: [],
    end: null,
    withoutValue: null,
    ...expected,
  });
});

const resultField: Condition = {
  kind: "is",
  value: { from: "result", step: "build", field: "title" },
  expected: true,
};
test.each<[string, Condition, AcceptedResult]>([
  ["the activity had no change to inspect", changeExists(false), noChange],
  [
    "the activity is not in the path",
    { ...changeExists(false), value: { from: "change", step: "other", fact: "exists" } },
    changed,
  ],
  ["a field of a result", resultField, changed],
])("a condition without a value stops the path: %s", (_name, condition, result) => {
  const steps = [
    build,
    choose([], []),
    choose(
      [
        [condition, [unchanged]],
        [changeExists(true), [publish]],
      ],
      [publish],
    ),
    published,
  ];
  expect(advanceOver(steps, { "0": result })).toEqual({
    due: [],
    decisions: [{ position: "1", case: "otherwise" }],
    end: null,
    withoutValue: "2",
  });
});

/** The path of a process, read from its text alone. Returns whether it got to an end. */
function* interpret(
  steps: readonly Step[],
  exists: boolean,
  prefix = "",
): Generator<string, boolean> {
  for (const [index, step] of steps.entries()) {
    const position = `${prefix}${index}`;
    if (step.kind !== "choose") {
      yield `${position} ${step.kind}`;
      if (step.kind === "end") return true;
      continue;
    }
    const found = step.cases.findIndex(({ when }) => when.expected === exists);
    yield `${position} ${found === -1 ? "otherwise" : found}`;
    const [segment, inside] =
      found === -1 ? ["otherwise", step.otherwise.steps] : [`c${found}`, step.cases[found]!.steps];
    if (yield* interpret(inside, exists, `${position}/${segment}/`)) return true;
  }
  return false;
}

/** The path of the engine: each answer is recorded before the next question. */
function follow(steps: readonly Step[], exists: boolean): string[] {
  const path: string[] = [];
  const results: Record<string, AcceptedResult> = {};
  const decisions: Decision[] = [];
  for (;;) {
    const next = advanceOver(steps, results, decisions);
    decisions.push(...next.decisions);
    path.push(...next.decisions.map((decision) => `${decision.position} ${decision.case}`));
    if (next.end) return [...path, `${next.end.position} end`];
    const [due] = next.due;
    if (!due || results[due.position]) throw new Error(`It stopped after ${path.join(", ")}`);
    path.push(`${due.position} ${due.step.kind}`);
    results[due.position] = due.step.kind === "agent" ? { change: { exists } } : noChange;
  }
}

const standard = [
  build,
  choose([[changeExists(false), [end("nothing-to-change")]]], [publish, published]),
];
const nested = [
  build,
  choose(
    [
      [
        changeExists(true),
        [
          choose([[changeExists(false), [unchanged]]], [publish]),
          choose([[changeExists(false), [unchanged]]], []),
        ],
      ],
    ],
    [
      choose(
        [
          [changeExists(true), [unchanged]],
          [changeExists(false), []],
        ],
        [publish],
      ),
    ],
  ),
  choose([[changeExists(false), [unchanged]]], [publish]),
  published,
];
test.each([
  ["standard", standard, true],
  ["standard", standard, false],
  ["nested", nested, true],
  ["nested", nested, false],
])("%s takes the path of its text, with `change.exists` %s", (_name, steps, exists) => {
  expect(follow(steps, exists)).toEqual([...interpret(steps, exists)]);
});
