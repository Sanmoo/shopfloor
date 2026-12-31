import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { describe, expect, test } from "vitest";
import type { Level } from "../../src/api/types.ts";
import { firstLevel } from "../../src/domain/orders.ts";
import {
  mayAnswer,
  mayCheckAgain,
  mayFinish,
  mayStart,
  mustCease,
  type Restriction,
} from "../../src/domain/recording.ts";
import { firstProgress, type Judgement, newRun, type Run } from "../../src/domain/run.ts";
import { invocation, occurrence, resultWith } from "../invocation.ts";
import { requestOf } from "../request.ts";
import { stopFor } from "../stops.ts";

const run: Run = {
  ...newRun(
    requestOf("r1", "u1"),
    { level: firstLevel, reserve: undefined },
    firstProgress(sampleDefinition().processes["standard"]!),
  ),
  occurrences: [occurrence()],
};
const at = (level: Level): Partial<Run> => ({ level: { version: 1, level } });
const accepted = occurrence({ result: resultWith(null) });
const none: Restriction = { start: false, finish: false };
const asked = { position: "0", attempt: 2 };

type Case<Asked> = [
  string,
  { run?: Partial<Run>; restriction?: Restriction; asked?: Partial<Asked> },
];
const notCurrent: Case<typeof asked>[] = [
  ["the run is concluded", { run: { outcome: "concluded" } }],
  ["the run is ended", { run: { outcome: "ended" } }],
  ["it is another attempt", { asked: { attempt: 1 } }],
  ["it is another occurrence", { asked: { position: "2" } }],
  ["the occurrence has its result", { run: { occurrences: [accepted] } }],
];

describe("an attempt, an invocation or a native activity begins", () => {
  const start = { ...asked, hasBalance: true, mustLeaveSandbox: false };
  test("with everything it needs", () => expect(mayStart(run, none, start)).toBe(true));
  test.each<Case<typeof start>>([
    ...notCurrent,
    ["it is suspended", { run: at("suspended") }],
    ["it is interrupted", { run: at("interrupted") }],
    ["it is ended by the requester", { run: at("ended") }],
    ["the Installation withholds `start`", { restriction: { start: true, finish: false } }],
    ["the Installation withholds `finish`", { restriction: { start: false, finish: true } }],
    ["an invocation did not end", { run: { invocations: [invocation()] } }],
    ["it has no balance", { asked: { hasBalance: false } }],
    ["the Sandbox has to be left", { asked: { mustLeaveSandbox: true } }],
  ])("not when %s", (_name, change) => {
    const now = { ...run, ...change.run };
    expect(mayStart(now, change.restriction ?? none, { ...start, ...change.asked })).toBe(false);
  });
});

describe("a delivery is accepted, sent back or ended by a native activity", () => {
  test.each<Case<typeof asked>>([
    ["free", {}],
    ["suspended", { run: at("suspended") }],
    ["with `start` withheld", { restriction: { start: true, finish: false } }],
  ])("%s", (_name, change) => {
    expect(mayFinish({ ...run, ...change.run }, change.restriction ?? none, asked)).toBe(true);
  });
  test.each<Case<typeof asked>>([
    ...notCurrent,
    ["it is interrupted", { run: at("interrupted") }],
    ["it is ended by the requester", { run: at("ended") }],
    ["the Installation withholds `finish`", { restriction: { start: false, finish: true } }],
  ])("not when %s", (_name, change) => {
    const now = { ...run, ...change.run };
    const it = { ...asked, ...change.asked };
    expect(mayFinish(now, change.restriction ?? none, it)).toBe(false);
  });
});

describe("what could not be brought is judged once more", () => {
  const delivered = (judgement: Judgement | null) => ({
    occurrences: [occurrence({ delivery: { number: 1, judgement } })],
  });
  const atRisk = stopFor({ ...run, ...delivered(null) }, ["not-preserved"], {
    now: "",
    newId: () => "p1",
  });
  test.each<Case<typeof asked>>([
    ["free", {}],
    ["suspended", { run: at("suspended") }],
    ["interrupted", { run: at("interrupted") }],
  ])("%s", (_name, change) => {
    expect(mayCheckAgain({ ...atRisk, ...change.run }, asked)).toBe(true);
  });
  const elsewhere = atRisk.stops.map((stop) => ({ ...stop, position: "2" }));
  const { stops: others } = stopFor(run, ["failed"], { now: "", newId: () => "p1" });
  test.each<Case<typeof asked>>([
    ...notCurrent,
    ["it is ended by the requester", { run: at("ended") }],
    ["nothing is at risk", { run: { stops: others } }],
    ["it was judged", { run: delivered({ kind: "approved", version: null, change: null }) }],
    ["it is of another occurrence", { run: { stops: elsewhere } }],
  ])("not when %s", (_name, change) => {
    const it = { ...asked, ...change.asked };
    expect(mayCheckAgain({ ...atRisk, ...change.run }, it)).toBe(false);
  });
});

describe("an answer about a native activity holds", () => {
  const answer = { ...asked, number: 3, last: 2 };
  test("the newest one", () => expect(mayAnswer(run, answer)).toBe(true));
  test.each<Case<typeof answer>>([
    ...notCurrent,
    ["it has the same number", { asked: { number: 2 } }],
    ["it is older", { asked: { number: 1 } }],
  ])("not when %s", (_name, change) => {
    expect(mayAnswer({ ...run, ...change.run }, { ...answer, ...change.asked })).toBe(false);
  });
});

/** What is under way at each level. */
test.each<{
  level: Level;
  turnGoesOn: boolean;
  deliveryIsAccepted: boolean;
  answerHolds: boolean;
  nextBegins: boolean;
}>([
  {
    level: "free",
    turnGoesOn: true,
    deliveryIsAccepted: true,
    answerHolds: true,
    nextBegins: true,
  },
  {
    level: "suspended",
    turnGoesOn: true,
    deliveryIsAccepted: true,
    answerHolds: true,
    nextBegins: false,
  },
  {
    level: "interrupted",
    turnGoesOn: false,
    deliveryIsAccepted: false,
    answerHolds: true,
    nextBegins: false,
  },
  {
    level: "ended",
    turnGoesOn: false,
    deliveryIsAccepted: false,
    answerHolds: true,
    nextBegins: false,
  },
])("$level: what goes on and what does not", ({ level, ...expected }) => {
  const now = { ...run, ...at(level) };
  expect({
    turnGoesOn: !mustCease(now, none),
    deliveryIsAccepted: mayFinish(now, none, asked),
    answerHolds: mayAnswer(now, { ...asked, number: 1, last: 0 }),
    nextBegins: mayStart(now, none, { ...asked, hasBalance: true, mustLeaveSandbox: false }),
  }).toEqual(expected);
});

test("the Installation and the requester: the stricter one holds, and neither lifts the other", () => {
  const stopping = { start: true, finish: true };
  expect(mustCease(run, stopping)).toBe(true);
  expect(mustCease(run, { start: true, finish: false })).toBe(false);
  expect(mustCease({ ...run, ...at("interrupted") }, { start: true, finish: false })).toBe(true);
  expect(mustCease({ ...run, ...at("suspended") }, stopping)).toBe(true);
});
