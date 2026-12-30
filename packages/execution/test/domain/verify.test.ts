import { expect, test } from "vitest";
import type { Stop, StopCode } from "../../src/api/types.ts";
import { advance, type AdvanceFunction } from "../../src/domain/advance.ts";
import { firstLevel } from "../../src/domain/orders.ts";
import type { AcceptedResult, Process, Step } from "../../src/domain/process.ts";
import { newRun, type Occurrence, type Run, unreadableProcess } from "../../src/domain/run.ts";
import { occurrence } from "../invocation.ts";
import { requestOf } from "../request.ts";
import { verify } from "./verify.ts";

const end = (name: string): Step => ({ kind: "end", name, outcome: "complete", show: [] });
const build: Step = {
  kind: "agent",
  name: "build",
  agent: "builder",
  prompt: "build",
  sandbox: "heavy",
  modifiesChange: true,
  limits: { attempts: 3, minutes: 90, costMicroUsd: 12_500_000 },
  result: {},
};
const publish: Step = {
  kind: "publish",
  title: { from: "result", step: "build", field: "title" },
  body: { from: "result", step: "build", field: "body" },
  show: [],
  limits: { attempts: 3 },
};
/** `0` build, `1` choose, `1/c0/0` nothing-to-change, `1/otherwise/0` publish, `1/otherwise/1` published. */
const standard: Process = {
  description: "Um processo.",
  limits: { minutes: 180, costMicroUsd: 20_000_000 },
  entries: {
    implement: [
      build,
      {
        kind: "choose",
        name: "next",
        cases: [
          {
            when: {
              kind: "is",
              value: { from: "change", step: "build", fact: "exists" },
              expected: false,
            },
            steps: [end("nothing-to-change")],
          },
        ],
        otherwise: { steps: [publish, end("published")] },
      },
    ],
  },
};

const changed = { change: { exists: true } };
const notChanged = { change: { exists: false } };
const noChange = { change: null };
const at = (position: string, result: AcceptedResult | null = null): Occurrence =>
  occurrence({ position, result });
const otherwise = { position: "1", case: "otherwise" } as const;
const nothingToChange = { position: "1", case: 0 } as const;

const runWith = (progress: Partial<Run>): Run => ({
  ...newRun(
    requestOf("r1", "u1"),
    { level: firstLevel, reserve: undefined },
    { occurrences: [], decisions: [], end: null, stops: [] },
  ),
  ...progress,
});
const publishing = {
  occurrences: [at("0", changed), at("1/otherwise/0")],
  decisions: [otherwise],
};
const published = {
  occurrences: [at("0", changed), at("1/otherwise/0", noChange)],
  decisions: [otherwise],
  end: { position: "1/otherwise/1" },
};
const unchanged = {
  occurrences: [at("0", notChanged)],
  decisions: [nothingToChange],
  end: { position: "1/c0/0" },
};
const unreadable = unreadableProcess("s1", "2026-12-30T10:00:00.000Z");
/** Nothing opens this stop yet, so its code is not in the type. */
const withoutValue: Stop = {
  ...unreadable,
  position: "1",
  causes: [{ ...unreadable.causes[0]!, code: "condition-without-value" as StopCode }],
};
const lacking = { occurrences: [at("0", noChange)], stops: [withoutValue] };

test.each<[string, Partial<Run>]>([
  ["the first activity is due", { occurrences: [at("0")] }],
  ["the second one is due", publishing],
  ["the end was reached", published],
  ["the end of the other case was reached", unchanged],
  ["a condition without a value, with its stop", lacking],
  ["suspended", { ...publishing, level: { version: 1, level: "suspended" } }],
  ["interrupted", { ...publishing, level: { version: 1, level: "interrupted" } }],
  ["a process that nobody could read", { stops: [unreadable] }],
  ["a process that cannot be read anymore", { ...publishing, stops: [unreadable] }],
])("a record that may be: %s", (_name, progress) => {
  expect(verify(standard, runWith(progress))).toEqual([]);
});

test("a record that may be: it only had to end, and its process cannot be read anymore", () => {
  const process = { ...standard, entries: { implement: [end("done")] } };
  const ended = runWith({ end: { position: "0" }, stops: [unreadable] });
  expect(verify(process, ended)).toEqual([]);
});

test.each<[string, Partial<Run>, readonly string[]]>([
  ["what is due is missing", { occurrences: [] }, ["0 is due, and is not recorded"]],
  [
    "what is recorded is not due",
    { occurrences: [at("0"), at("1/otherwise/0")] },
    ["1/otherwise/0 is recorded, and is not due"],
  ],
  [
    "a decision is missing",
    { ...publishing, decisions: [] },
    ["1 otherwise is the decision, and is not recorded"],
  ],
  [
    "a decision goes against its condition",
    { ...publishing, decisions: [otherwise, nothingToChange] },
    ["1 0 is recorded, and is not the decision"],
  ],
  [
    "the end is missing",
    { ...published, end: null },
    ["1/otherwise/1 is the end, and is not recorded"],
  ],
  [
    "an end that was not reached",
    { ...publishing, end: { position: "1/c0/0" } },
    ["1/c0/0 is recorded, and is not the end"],
  ],
  [
    "no stop for a condition without a value",
    { ...lacking, stops: [] },
    ["1 has no value, and no stop"],
  ],
  [
    "the stop is of another condition",
    { ...lacking, stops: [{ ...withoutValue, position: "2" }] },
    ["1 has no value, and no stop", "2 has a stop, and does not lack a value"],
  ],
  [
    "the same activity is recorded twice: it would run twice",
    { ...publishing, occurrences: [...publishing.occurrences, at("1/otherwise/0")] },
    ["1/otherwise/0 is recorded twice"],
  ],
  [
    "the same decision is recorded twice",
    { ...publishing, decisions: [otherwise, otherwise] },
    ["1 otherwise is recorded twice"],
  ],
  [
    "the same condition has two stops",
    { ...lacking, stops: [withoutValue, withoutValue] },
    ["1 is recorded twice"],
  ],
  [
    "nothing is recorded, and the stop is not of the process",
    { stops: [withoutValue] },
    ["0 is due, and is not recorded", "1 has a stop, and does not lack a value"],
  ],
  [
    "a result that is not of the path",
    { ...unchanged, occurrences: [at("0", notChanged), at("1/otherwise/0", noChange)] },
    ["1/otherwise/0 has a result, and is not of the path"],
  ],
  [
    "a result before the one it depends on: it would publish twice",
    { occurrences: [at("0"), at("1/otherwise/0", noChange)] },
    ["1/otherwise/0 has a result, and is not of the path"],
  ],
])("a record that cannot be: %s", (_name, progress, problems) => {
  expect(verify(standard, runWith(progress))).toEqual(problems);
});

test.each<[string, AdvanceFunction]>([
  ["it forgets the decisions", (...input) => ({ ...advance(...input), decisions: [] })],
  [
    "it always takes the first case",
    (process, entry, { results }) =>
      advance(process, entry, { results, decisions: new Map([["1", nothingToChange]]) }),
  ],
  ["nothing is ever due", (...input) => ({ ...advance(...input), due: [] })],
])("a calculation that was changed: %s", (_name, calculate) => {
  expect(verify(standard, runWith(publishing), calculate)).not.toEqual([]);
});
