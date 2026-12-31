import { describe, expect, test } from "vitest";
import type { Value } from "../../src/api/types.ts";
import type { ChangeFacts } from "../../src/api/change-around-activity.ts";
import { outputProblems, returnedText } from "../../src/domain/output.ts";
import type { Field } from "../../src/domain/process.ts";

const text = (presence: Field["presence"] = "required", maxLength = 5): Field => ({
  type: "text",
  maxLength,
  presence,
});
const alerts: Field = { type: "alerts", presence: "required" };
const produced: ChangeFacts = { produced: true, exists: true, hasPullRequest: true };

const problemsOf = (
  fields: Readonly<Record<string, Field>>,
  output: Value | undefined,
  change: ChangeFacts | null = produced,
) => outputProblems({ fields, output, change, bytesOf: (value) => Buffer.byteLength(value) });

/** So many alerts of 500 characters, each one of so many bytes. */
const long = (count: number, character: string) => Array<string>(count).fill(character.repeat(500));

test.each<{ what: string; field: Field; value: Value; problems: readonly string[] }>([
  { what: "a text", field: text(), value: "fixed", problems: [] },
  {
    what: "a text above the limit",
    field: text(),
    value: "fixes!",
    problems: ["it: 6 characters, and the limit is 5"],
  },
  { what: "five characters of ten bytes", field: text(), value: "ééééé", problems: [] },
  { what: "five characters of two halves", field: text(), value: "🙂🙂🙂🙂🙂", problems: [] },
  {
    what: "six characters of two halves",
    field: text(),
    value: "🙂🙂🙂🙂🙂🙂",
    problems: ["it: 6 characters, and the limit is 5"],
  },
  { what: "an empty text", field: text(), value: "", problems: ["it: must not be empty"] },
  { what: "a number as a text", field: text(), value: 5, problems: ["it: must be text"] },
  { what: "null as a text", field: text(), value: null, problems: ["it: must be text"] },
  {
    what: "an optional text of another type",
    field: text("optional"),
    value: ["fixed"],
    problems: ["it: must be text"],
  },
  { what: "no alert", field: alerts, value: [], problems: [] },
  { what: "a text as alerts", field: alerts, value: "careful", problems: ["it: must be a list"] },
  {
    what: "an object as alerts",
    field: alerts,
    value: { length: 0 },
    problems: ["it: must be a list"],
  },
  {
    what: "items that are not alerts",
    field: alerts,
    value: ["careful", "", 3],
    problems: ["it[1]: must not be empty", "it[2]: must be text"],
  },
  {
    what: "an alert above the limit",
    field: alerts,
    value: ["é".repeat(500), "a".repeat(501)],
    problems: ["it[1]: 501 characters, and the limit is 500"],
  },
  { what: "20 alerts", field: alerts, value: Array<string>(20).fill("a"), problems: [] },
  {
    what: "21 alerts",
    field: alerts,
    value: Array<string>(21).fill("a"),
    problems: ["it: 21 items, and the limit is 20"],
  },
  { what: "alerts of 8 000 bytes", field: alerts, value: long(8, "é"), problems: [] },
  {
    what: "alerts of 8 001 bytes, in 4 001 characters",
    field: alerts,
    value: [...long(8, "é"), "a"],
    problems: ["it: 8001 bytes, and the limit is 8000"],
  },
])("$what", ({ field, value, problems }) => {
  expect(problemsOf({ it: field }, { it: value })).toEqual(problems);
});

describe("a field that did not come", () => {
  const noPullRequest = { ...produced, hasPullRequest: false };
  test.each<{ presence: Field["presence"]; change: ChangeFacts | null; isRequired: boolean }>([
    { presence: "required", change: produced, isRequired: true },
    { presence: "optional", change: null, isRequired: false },
    { presence: "noPullRequest", change: noPullRequest, isRequired: true },
    { presence: "noPullRequest", change: produced, isRequired: false },
    { presence: "noPullRequest", change: { ...noPullRequest, exists: false }, isRequired: false },
    { presence: "noPullRequest", change: null, isRequired: false },
    { presence: "noNewVersion", change: { ...produced, produced: false }, isRequired: true },
    { presence: "noNewVersion", change: produced, isRequired: false },
    { presence: "noNewVersion", change: null, isRequired: true },
  ])("$presence, with $change: $isRequired", ({ presence, change, isRequired }) => {
    expect(problemsOf({ it: text(presence) }, {}, change)).toEqual(
      isRequired ? ["it: required"] : [],
    );
  });

  test("the name of something that every object has does not count as a field", () => {
    expect(problemsOf({ constructor: text() }, {})).toEqual(["constructor: required"]);
    expect(problemsOf({}, { constructor: "a" })).toEqual([
      "constructor: not a field of this result",
    ]);
  });
});

test("says every problem at once", () => {
  const fields = { title: text(), body: text(), justification: text("noNewVersion"), alerts };
  const output = { body: "too long", alerts: long(21, "é").with(1, ""), extra: 1, more: null };
  expect(problemsOf(fields, output, { ...produced, produced: false })).toEqual([
    "title: required",
    "body: 8 characters, and the limit is 5",
    "justification: required",
    "alerts: 21 items, and the limit is 20",
    "alerts: 20000 bytes, and the limit is 8000",
    "alerts[1]: must not be empty",
    "extra: not a field of this result",
    "more: not a field of this result",
  ]);
});

test("a result that did not come is a problem, also when no field is required", () => {
  expect(problemsOf({ it: text("optional") }, undefined)).toEqual([
    "No result was delivered: call deliverResult.",
  ]);
});

test.each<{ output: Value }>([{ output: null }, { output: "fixed" }, { output: [] }])(
  "$output is not a result, also when no field is required",
  ({ output }) => {
    expect(problemsOf({ it: text("optional") }, output)).toEqual(["The result must be an object."]);
  },
);

test("the agent reads one problem in each line", () => {
  expect(returnedText(["title: required", "body: must be text"])).toBe(
    `The Factory did not accept this result. Fix every item below and deliver the whole result again.

title: required
body: must be text`,
  );
});
