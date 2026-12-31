import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { describe, expect, test } from "vitest";
import type { Risk } from "../../src/api/types.ts";
import { noteSituation } from "../../src/domain/cessation.ts";
import { accept, judge, nextOf } from "../../src/domain/judgement.ts";
import { isWaitingForAgent } from "../../src/domain/preparation.ts";
import type { Judgement, Run, Sandbox } from "../../src/domain/run.ts";
import {
  beginSaving,
  discardWork,
  giveUpSaving,
  leaveEnvironment,
  noteSaved,
  turnsIn,
} from "../../src/domain/saving.ts";
import { invocation, occurrence, sandbox } from "../invocation.ts";
import { started } from "../started.ts";

const at = "2026-12-30T10:05:00.000Z";
const moment = { now: at, newId: () => "p1" };
const turn = { from: at, to: at, markedAt: at };
const over = invocation({
  turns: [turn, turn],
  end: { at, cause: "level" },
  goneAt: at,
  endedAt: at,
  commands: "stopped",
});
const risk: Risk = {
  episode: "e1",
  cause: { code: "sandbox-silent", text: "o ambiente não responde" },
  safePoint: "c1",
  atRisk: [],
  dataMissing: true,
};
const delivery = (judgement: Judgement | null) => ({ number: 4, output: {}, judgement });
/** Two turns were in the sandbox, and nobody saved what they left. */
const runWith = (place: Partial<Sandbox> = {}, judgement?: Judgement | null): Run => ({
  ...started,
  allocation: "a1",
  sandbox: sandbox(place),
  occurrences: [occurrence(judgement === undefined ? {} : { delivery: delivery(judgement) })],
  invocations: [over],
});
const leaving = beginSaving(runWith(), true);
const refused = noteSaved(leaving, { kind: "not-preserved", risk }, moment);
const atRisk = [
  { stop: "p1", position: "0", causes: [{ code: "not-preserved", details: { risk } }] },
];

describe("the question", () => {
  test("each one has its number, and one without an answer stays the same one", () => {
    const first = beginSaving(runWith(), false);
    expect(first).toMatchObject({
      occurrences: [{ preservations: 1 }],
      sandbox: { preservation: { isFinal: false, answer: null } },
    });
    expect(beginSaving(first, false)).toBe(first);
    // The sandbox does not go on any more: it is another question.
    const last = beginSaving(first, true);
    expect(last).toMatchObject({
      occurrences: [{ preservations: 2 }],
      sandbox: { preservation: { isFinal: true, answer: null } },
    });
    expect(beginSaving(last, true)).toBe(last);
  });

  test("nobody is asked about what the team gave up", () => {
    expect(beginSaving(runWith({ isDiscarded: true }), true)).toMatchObject({
      occurrences: [{ preservations: 0 }],
      sandbox: { preservation: { isFinal: true, answer: "safe" } },
    });
  });
});

describe("the answer", () => {
  test.each(["preserved", "nothing-to-preserve", "loss-recorded"] as const)("%s", (kind) => {
    const goesOn = noteSaved(beginSaving(runWith(), false), { kind }, moment);
    expect(goesOn.sandbox).toMatchObject({ savedTurns: 2, inspectedTurns: 0, preservation: null });
    const left = noteSaved(leaving, { kind }, moment);
    expect(left.sandbox).toMatchObject({ preservation: { isFinal: true, answer: "safe" } });
  });

  test("the work may be lost: the run stops, and what was asked again takes the cause out", () => {
    expect(refused).toMatchObject({
      sandbox: { savedTurns: 0, preservation: { isFinal: true, answer: risk } },
      stops: atRisk,
    });
    // Whether it answers changes nothing: the team asks. Only its end does.
    const { sandbox: silent } = noteSituation(refused, "sb1", "verifying", moment);
    expect(silent).toEqual({ ...refused.sandbox, isSilent: true });
    const asked = noteSituation(refused, "sb1", "ceased", moment);
    expect(asked).toMatchObject({
      sandbox: { isLost: true, preservation: { isFinal: true, answer: null } },
      // Nobody works there: no attempt fails.
      occurrences: [{ isAttemptOpen: true, preservations: 2 }],
      stops: atRisk,
    });
    expect(noteSaved(asked, { kind: "loss-recorded" }, moment)).toMatchObject({
      sandbox: { preservation: { answer: "safe" } },
      stops: [],
    });
  });

  test("a sandbox that is being left is gone after its work was saved: nothing else is asked, and no attempt fails", () => {
    const left = noteSaved(leaving, { kind: "preserved" }, moment);
    expect(noteSituation(left, "sb1", "ceased", moment)).toEqual({
      ...left,
      sandbox: { ...left.sandbox, isLost: true },
    });
  });

  test("a delivery that nobody could judge there does not count any more; one that nobody asked about waits", () => {
    const saved = (judgement: Judgement | null) =>
      noteSaved(beginSaving(runWith({}, judgement), true), { kind: "preserved" }, moment)
        .occurrences[0]!.delivery!.judgement;
    expect(saved({ kind: "not-preserved" })).toEqual({ kind: "discarded" });
    expect(saved(null)).toBeNull();
  });

  test("nobody asked: nothing changes", () => {
    const run = runWith();
    expect(noteSaved(run, { kind: "preserved" }, moment)).toBe(run);
    expect(noteSaved(refused, { kind: "preserved" }, moment)).toBe(refused);
    const none = { ...run, sandbox: null };
    expect(giveUpSaving(none, moment)).toBe(none);
  });

  test("nobody knows it, because of a defect: only to ask again takes it away", () => {
    const { stops, sandbox: place } = giveUpSaving(leaving, moment);
    const cause = {
      code: "preservation-failed",
      text: "um defeito da Factory impediu de guardar o progresso",
    };
    const unknown = { episode: null, cause, safePoint: null, atRisk: [], dataMissing: true };
    expect(stops).toMatchObject([
      {
        causes: [
          { code: "not-preserved", fact: cause, acts: ["checkAgain"], details: { risk: unknown } },
        ],
      },
    ]);
    expect(place!.preservation!.answer).toEqual(unknown);
  });
});

describe("the team gives up the work", () => {
  test.each<[string, Judgement | null, string]>([
    ["nobody could judge it", { kind: "not-preserved" }, "discarded"],
    ["nobody judged it yet", null, "discarded"],
    [
      "it was approved, and is in the Installation",
      { kind: "approved", version: "c2", change: null },
      "approved",
    ],
  ])("the delivery, when %s", (_name, judgement, kind) => {
    const given = discardWork(runWith({}, judgement), "0");
    expect(given).toMatchObject({
      sandbox: { isDiscarded: true, preservation: null },
      occurrences: [{ isAttemptOpen: true, delivery: { judgement: { kind } } }],
    });
  });

  test("an answer that was still to come does not count", () => {
    for (const isFinal of [true, false]) {
      const given = discardWork(beginSaving(runWith(), isFinal), "0");
      expect(noteSaved(given, { kind: "not-preserved", risk }, moment)).toBe(given);
    }
  });

  test("there is no sandbox any more", () => {
    const run = { ...runWith({}, null), sandbox: null };
    expect(discardWork(run, "0")).toMatchObject({
      sandbox: null,
      occurrences: [{ delivery: { judgement: { kind: "discarded" } } }],
    });
  });
});

test("while its sandbox is being left, no agent is due, whatever was answered, and nobody judges what was delivered there", () => {
  const isDue = (run: Run) => isWaitingForAgent(run, run.occurrences[0]!);
  expect(isDue(runWith({ savedTurns: 2 }))).toBe(true);
  for (const answer of [null, "safe", risk] as const) {
    const preservation = { isFinal: true, answer };
    expect(isDue(runWith({ savedTurns: 2, preservation }))).toBe(false);
    const run = runWith({ savedTurns: 2, preservation }, null);
    expect(nextOf(run, "0", () => false)).toBeNull();
  }
  expect(nextOf(runWith({}, null), "0", () => false)).toBe("judge");
});

describe("the environment is left", () => {
  const event = { kind: "environment-released", at, allocation: "a1" };
  test("the slot goes", () => {
    const left = leaveEnvironment(noteSaved(leaving, { kind: "preserved" }, moment), at);
    const gone = { allocation: null, sandbox: null, retained: null, environmentEvents: [event] };
    expect(left).toMatchObject(gone);
    expect(leaveEnvironment({ ...runWith(), sandbox: null }, at)).toMatchObject(gone);
  });
  test("with work that nobody saved, it stays with who may still save it", () => {
    expect(leaveEnvironment(refused, at)).toMatchObject({
      allocation: null,
      sandbox: null,
      retained: { allocation: "a1", episode: "e1", cause: risk.cause },
      environmentEvents: [],
    });
  });
});

describe("what a delivery left is safe once Engineering accepted it", () => {
  const acceptable = { kind: "acceptable", version: "c2", change: null } as const;
  const waiting = (output?: object) => {
    const run = runWith();
    const own = { number: 1, judgement: null, ...(output && { output }) } as const;
    return { ...run, occurrences: [occurrence({ delivery: own as never })] };
  };
  test("also when its form is wrong", () => {
    for (const problems of [[], ["title: required"]])
      expect(judge(waiting({}), "0", acceptable, problems, moment).sandbox).toMatchObject({
        inspectedTurns: 2,
        savedTurns: 2,
      });
  });
  test("an agent that stopped without a delivery: nobody looked at what it left", () => {
    const run = judge(waiting(), "0", { ...acceptable, version: null }, ["x"], moment);
    expect(run.occurrences[0]!.delivery).toMatchObject({ judgement: { kind: "returned" } });
    expect(run.sandbox).toMatchObject({ inspectedTurns: 0, savedTurns: 0 });
  });
  test("what is not in it, or could not be judged, is still only there", () => {
    const inspections = [
      { kind: "correctable", reasons: [] },
      { kind: "integrity-lost", fact: risk.cause },
    ] as const;
    for (const inspection of inspections)
      expect(judge(waiting({}), "0", inspection, [], moment).sandbox!.savedTurns).toBe(0);
  });
  test("the result is accepted beside work at risk: the stop stays, and somebody may still answer it", () => {
    const change = { produced: true, exists: true, hasPullRequest: false };
    const approved: Judgement = { kind: "approved", version: "c2", change };
    const { occurrences } = runWith({}, approved);
    const process = sampleDefinition().processes["standard"]!;
    const run = accept({ ...refused, occurrences }, "0", process, moment);
    expect(run).toMatchObject({ occurrences: [{ result: { version: "c2" } }, {}], stops: atRisk });
  });
});

test("only the turns of the sandbox of now count", () => {
  const run = runWith();
  expect(turnsIn(run)).toBe(2);
  expect(turnsIn({ ...run, invocations: [over, { ...over, sandbox: "sb0" }] })).toBe(2);
});
