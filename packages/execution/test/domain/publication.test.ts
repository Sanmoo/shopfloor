import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { describe, expect, test } from "vitest";
import { type Outcome, sampleOutcomes } from "../../api-test/publish-activity.ts";
import type { PublishAnswer } from "../../src/api/publish-activity.ts";
import type { StopCode } from "../../src/api/types.ts";
import { changeOccurrence } from "../../src/domain/cessation.ts";
import {
  applyAnswer,
  beginRequest,
  isWaitingToPublish,
  nextOfPublication,
  noteAnswer,
} from "../../src/domain/publication.ts";
import type { Occurrence, Publication, Run } from "../../src/domain/run.ts";
import { checkAgain } from "../../src/domain/stop-acts.ts";
import { stopForDefect } from "../../src/domain/stops.ts";
import { publishable } from "../application/publishing.ts";
import { started } from "../started.ts";
import { stopFor } from "../stops.ts";
import { verify } from "./verify.ts";

const process = sampleDefinition().processes["standard"]!;
const free = { start: false, finish: false };
const momentAt = (minute: string, id: string) => ({
  now: `2026-12-30T10:${minute}:00.000Z`,
  newId: () => id,
});
type Kind = PublishAnswer["kind"];

const runWith = (change: Partial<Publication> = {}, own: Partial<Occurrence> = {}): Run => ({
  ...started,
  ...publishable(change, own),
});
const publishOf = (run: Run): Occurrence => run.occurrences[1]!;
const begun = beginRequest(runWith(), "2");
const delay = { reason: { code: "level", text: "suspenso" }, since: "2026-12-30T10:01:00.000Z" };
/** Nobody got it yet, and something keeps it from being asked for again. */
const asked = changeOccurrence(begun, "2", (each) => ({ ...each, delay }));
const answered = (run: Run, outcome: Outcome, number: number) =>
  noteAnswer(run, { position: "2", attempt: publishOf(run).attempt }, {
    ...outcome,
    number,
  } as PublishAnswer);
const afterwards = (run: Run, kind: Kind, number: number, minute: string, id = `p${number}`) =>
  applyAnswer(answered(run, sampleOutcomes[kind], number), "2", process, momentAt(minute, id));

/** What the activity is after each answer, whatever came before. */
const table: Readonly<
  Record<
    Kind,
    {
      readonly isAttemptOpen: boolean;
      readonly phase: Publication["phase"];
      readonly isWaiting?: true;
      readonly stops?: StopCode;
      readonly isDone?: true;
    }
  >
> = {
  "under-way": { isAttemptOpen: true, phase: "applied" },
  uncertain: { isAttemptOpen: true, phase: "applied", isWaiting: true },
  unresolved: { isAttemptOpen: true, phase: "applied", stops: "native-unresolved" },
  done: { isAttemptOpen: false, phase: "applied", isDone: true },
  held: { isAttemptOpen: true, phase: "applied", stops: "native-held" },
  refused: { isAttemptOpen: false, phase: "due", stops: "native-refused" },
  "no-effect": { isAttemptOpen: false, phase: "due" },
};
const kinds = Object.keys(table) as Kind[];
const situations = ["asked", ...kinds.filter((kind) => kind !== "done")] as const;

describe.each(situations)("Publishing, and the activity is: %s", (situation) => {
  const before = situation === "asked" ? asked : afterwards(asked, situation, 5, "05");
  const stopped = situation === "asked" ? undefined : table[situation].stops;

  test.each(kinds)("%s, with a greater number", (kind) => {
    const { stops, isWaiting, isDone = false, ...expected } = table[kind];
    const run = afterwards(before, kind, 6, "06");
    const { isAttemptOpen, waiting, publication, result } = publishOf(run);
    expect({ isAttemptOpen, phase: publication!.phase }).toEqual(expected);
    expect(publishOf(run).delay).toBeNull();
    const since =
      situation === "uncertain" ? "2026-12-30T10:05:00.000Z" : "2026-12-30T10:06:00.000Z";
    expect(waiting).toEqual(isWaiting ? { kind: "publication", since } : null);
    // Another stop, and not the one of before.
    expect(run.stops).toMatchObject(
      stops ? [{ stop: "p6", position: "2", step: "publish", causes: [{ code: stops }] }] : [],
    );
    expect(run.resolvedStops).toEqual(stopped ? ["p5"] : []);
    expect(result !== null).toBe(isDone);
    expect(run.end?.position).toBe(isDone ? "3" : undefined);
    expect(verify(process, run)).toEqual([]);
  });

  test.each(kinds)("%s, with the same number and with a smaller one: nothing changes", (kind) => {
    const known = situation === "asked" ? answered(before, sampleOutcomes.uncertain, 5) : before;
    for (const number of [5, 4]) expect(answered(known, sampleOutcomes[kind], number)).toBe(known);
  });
});

test("done: the result has the version, and the end shows what was published", () => {
  const run = afterwards(asked, "done", 1, "06");
  expect(publishOf(run).result).toEqual({
    output: {},
    version: "c2",
    change: null,
    acceptedAt: "2026-12-30T10:06:00.000Z",
  });
  expect(run.end).toEqual({
    position: "3",
    outcome: "complete",
    show: [{ kind: "alerts", alerts: ["Look."] }],
  });
});

describe("what the stop says", () => {
  const causeOf = (kind: Kind, own: Partial<Occurrence> = {}) => {
    const run = beginRequest(runWith({}, { attempt: 1, ...own }), "2");
    return afterwards(run, kind, 1, "06").stops[0]?.causes;
  };
  const none = { spent: null, limits: null, profiles: [] };
  const detailsOf = (details: object | null) => ({ kind: "native", operation: "publish", details });
  const { held, refused, unresolved, "no-effect": lost } = sampleOutcomes;
  const attempts = { attempts: 2, minutes: null, costMicroUsd: null };
  test("held", () =>
    expect(causeOf("held")).toEqual([
      {
        ...none,
        code: "native-held",
        fact: held.fact,
        acts: ["checkAgain"],
        attempts: null,
        details: detailsOf(held.details),
      },
    ]));
  test("refused", () =>
    expect(causeOf("refused")).toEqual([
      {
        ...none,
        code: "native-refused",
        fact: refused.fact,
        acts: ["grantAttempt"],
        attempts: { used: 2, limit: 3 },
        details: detailsOf(refused.details),
      },
    ]));
  test("unresolved: nothing that the team asks here resolves it", () =>
    expect(causeOf("unresolved")).toEqual([
      {
        ...none,
        code: "native-unresolved",
        fact: unresolved.fact,
        acts: [],
        attempts: null,
        details: detailsOf(null),
      },
    ]));
  test("without effect, in the last attempt; and a newer answer resolves it", () => {
    expect(causeOf("no-effect")).toBeUndefined();
    expect(causeOf("no-effect", { limits: attempts })).toEqual([
      {
        ...none,
        code: "attempts-exhausted",
        fact: lost.fact,
        acts: ["grantAttempt"],
        attempts: { used: 2, limit: 2 },
        details: detailsOf(null),
      },
    ]);
    const run = beginRequest(runWith({}, { attempt: 1, limits: attempts }), "2");
    const after = afterwards(afterwards(run, "no-effect", 1, "06"), "uncertain", 2, "07");
    expect(after).toMatchObject({ stops: [], resolvedStops: ["p1"] });
  });
});

test("what stops the whole run, or says what the Factory broke: only the second goes with an answer", () => {
  const defect = { operation: "native-activity", times: 6 } as const;
  const own = stopForDefect(asked, "2", defect, momentAt("01", "p1"));
  const run = stopFor(own, ["reserve-exhausted"], momentAt("02", "p2"));
  expect(afterwards(run, "held", 3, "06")).toMatchObject({
    stops: [{ stop: "p2" }, { stop: "p3", causes: [{ code: "native-held" }] }],
    resolvedStops: ["p1"],
  });
});

test("each request has the next number, also in the next attempt; one that was not answered is the same", () => {
  expect(publishOf(asked)).toMatchObject({
    attempt: 1,
    publication: { request: 1, phase: "asked" },
  });
  expect(beginRequest(asked, "2")).toEqual(begun);
  const next = beginRequest(afterwards(asked, "no-effect", 1, "06"), "2");
  expect(publishOf(next)).toMatchObject({
    attempt: 2,
    isAttemptOpen: true,
    publication: { request: 2, phase: "asked" },
  });
});

describe("the team asks again about what was held", () => {
  const held = afterwards(asked, "held", 1, "06");
  const again = (run: Run) => checkAgain(run, run.stops[0]!, process, momentAt("07", "p7"));
  test("it is due once more, in the same attempt", () => {
    const { run, answer } = again(held);
    expect(answer).toEqual({ kind: "done", remaining: [] });
    expect(publishOf(run)).toEqual({
      ...publishOf(held),
      publication: { ...publishOf(held).publication, phase: "due" },
    });
  });
  test("a newer answer did not count yet, and nobody knows whether it was sent: nothing is due", () => {
    const run = answered(held, sampleOutcomes.uncertain, 2);
    expect(again(run).run).toMatchObject({ stops: [], resolvedStops: ["p1"] });
    expect(publishOf(again(run).run)).toBe(publishOf(run));
  });
});

describe("what it waits for", () => {
  const nextOf = (run: Run, { isKnown = true, restriction = free } = {}) =>
    nextOfPublication(run, publishOf(run), restriction, isKnown);
  const at = (run: Run, level: Run["level"]["level"]): Run => ({
    ...run,
    level: { version: 1, level },
  });
  const stop = (run: Run, code: StopCode) => stopFor(run, [code], momentAt("06", "p7"));
  const underWay = afterwards(asked, "under-way", 1, "06");
  const noted = answered(asked, sampleOutcomes.done, 1);

  test.each<[string, Run, Parameters<typeof nextOf>[1], ReturnType<typeof nextOf>]>([
    ["it is due", runWith(), {}, "ask"],
    ["it is due, and suspended: it says why it waits", at(runWith(), "suspended"), {}, "ask"],
    ["the reserve is over", stop(runWith(), "reserve-exhausted"), {}, null],
    ["the requester ended the run", at(runWith(), "ended"), {}, null],
    ["it may have been asked for by another Controller", asked, { isKnown: false }, "ask"],
    [
      "the same, with the reserve over: only to know",
      stop(asked, "reserve-exhausted"),
      { isKnown: false },
      "ask",
    ],
    ["nobody got the request", asked, {}, "ask"],
    ["nobody got the request, and the reserve is over", stop(asked, "reserve-exhausted"), {}, null],
    ["it is under way", underWay, {}, null],
    ["it was under way when another Controller fell", underWay, { isKnown: false }, "ask"],
    ["the requester ended it then", at(underWay, "ended"), { isKnown: false }, null],
    ["there is an answer", noted, {}, "apply"],
    ["there is an answer, and it is suspended", at(noted, "suspended"), {}, "apply"],
    ["there is an answer, and it is interrupted", at(noted, "interrupted"), {}, null],
    [
      "there is an answer, and the Installation stops",
      noted,
      { restriction: { start: true, finish: true } },
      null,
    ],
    ["there is an answer, and the reserve is over", stop(noted, "reserve-exhausted"), {}, "apply"],
    ["there is an answer, and no process", stop(noted, "process-unreadable"), {}, null],
    ["it was published", afterwards(asked, "done", 1, "06"), { isKnown: false }, null],
  ])("%s", (_name, run, known, expected) => expect(nextOf(run, known)).toBe(expected));

  test("an agent does the other one", () => {
    expect(nextOfPublication(started, started.occurrences[0]!, free, true)).toBeNull();
  });
  test("its own defect does not hold it: only the loop knows when to try again", () => {
    const failing = (operation: "native-activity" | "run-activity") =>
      stopForDefect(asked, "2", { operation, times: 6 }, momentAt("01", "p1"));
    expect(isWaitingToPublish(failing("native-activity"), publishOf(asked))).toBe(true);
    expect(isWaitingToPublish(failing("run-activity"), publishOf(asked))).toBe(false);
  });
});
