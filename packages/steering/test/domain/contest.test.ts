import { describe, expect, test } from "vitest";
import {
  askingSlot,
  environmentAnswered,
  isContesting,
  type SlotAnswer,
  slotAnswered,
} from "../../src/domain/work/contest.ts";
import type { Debt } from "../../src/domain/work/debts.ts";
import { type Notice, settled, slotFor } from "../../src/domain/work/due.ts";
import { evaluated, unread } from "../../src/domain/work/evaluation.ts";
import { environmentNeeded, environmentReleased, runEnded } from "../../src/domain/work/events.ts";
import {
  canceled,
  dueTo,
  interrupted,
  knownRun,
  paid,
  runAsked,
  runOver,
  seeking,
  type Work,
} from "../../src/domain/work/work.ts";
import { mergeSeen } from "../../src/domain/work/outcome.ts";
import { asked, newWork, nothingFound, over, spent } from "../runs.ts";

const now = "2026-12-26T10:00:00.000Z";
const cause = { code: "one", text: "one" };
const moment = { newId: () => "r9", now };
const notice: Notice = { notice: "a1", code: "work-limit", who: "ticket", openedAt: now };
const merge = { pullRequest: 7, branch: null };
const head = (number: number) => ({ run: "r1", number });

const look = (work: Work) => evaluated(work, nothingFound, { notices: [], now });
/** Nobody has to hear of it any more. */
const quiet = (work: Work): Work => ({ ...work, debts: { ...work.debts, queue: [] } });
const due = look(newWork("github:1:7"));
/** Its run let go of the first allocation, and asks for another one. */
const running = runAsked(due, asked("r1"));
const released = environmentReleased(running, head(1), "allocation of r1");
const needing = look(quiet(environmentNeeded(released, head(2), "need-1")));

const wanting = { "a run": due, "an environment": needing };
const allocationsToEnd = (work: Work) =>
  work.debts.queue.flatMap((debt) => (debt.kind === "end-allocation" ? debt.allocation : []));

describe.for(Object.entries(wanting))("who asks for a slot for %s", ([, work]) => {
  const open = askingSlot(work, "s1");

  /** Each one alone is enough. */
  const obstacles: Readonly<Record<string, (work: Work) => Work>> = {
    "somebody interrupted it": (one) => settled(interrupted(one, now), []),
    "it is being canceled": (one) => settled(canceled(one, cause), []),
    "it was merged": (one) => settled(mergeSeen(one, merge, now), []),
    "a notice waits for a command": (one) => settled(one, [notice]),
    "another module has a damaged record of it": (one) => unread(one, now),
    "nobody knows whether it was merged": (one) =>
      evaluated(one, { ...nothingFound, integration: "inconclusive" }, { notices: [], now }),
  };

  test("it competes, whether or not it has asked already", () => {
    expect([isContesting(work), isContesting(open)]).toEqual([true, true]);
    expect(settled(open, [{ ...notice, notice: null }])).toBe(open);
  });

  test.for(Object.entries(obstacles))(
    "it does not compete if %s, and what it asked for goes back",
    ([, step]) => {
      expect(isContesting(step(work))).toBe(false);
      expect(allocationsToEnd(step(work))).toEqual([]);
      const next = step(open);
      expect(next).toMatchObject({ seeks: null, slot: null });
      expect(allocationsToEnd(next)).toEqual(["s1"]);
      // Said once.
      expect(allocationsToEnd(step(next))).toEqual(["s1"]);
      // It is granted after all: nobody takes it.
      expect(slotAnswered(next, "s1", { kind: "granted" }, moment)).toBe(next);
    },
  );

  test("it does not compete while the allocation before is still to end, and keeps what it asked for", () => {
    const next = environmentReleased(
      { ...open, runs: runAsked(due, asked("r1")).runs },
      head(3),
      "allocation of r1",
    );
    expect([isContesting(next), next.slot]).toEqual([false, open.slot]);
    expect(isContesting(paid(next, dueTo(next, "resources")!))).toBe(true);
  });

  const answers: Readonly<Record<string, readonly [SlotAnswer, Partial<Work>, string[]]>> = {
    "there is none": [
      { kind: "unavailable", reason: { code: "no-slot" } },
      { slot: { id: "s1", refusal: "no-slot" } },
      [],
    ],
    "the one before is ending": [
      { kind: "owner-ending", id: "s0" },
      { slot: { id: "s1", refusal: "owner-ending" } },
      [],
    ],
    "the Work has one that it does not know": [
      { kind: "owner-active", id: "s0" },
      { slot: { id: "s1", refusal: "owner-ending" } },
      ["s0"],
    ],
    "that identity is ending": [{ kind: "ending" }, { slot: null }, []],
    "that identity is over": [{ kind: "ended" }, { slot: null }, []],
    "nobody knows it": [{ kind: "unknown" }, { slot: { id: "s1", refusal: null } }, []],
    "it is of somebody else": [
      { kind: "conflict" },
      {
        slot: null,
        failed: {
          step: "slot",
          failures: 1,
          since: now,
          retryAt: null,
          code: "conflict",
          reason: null,
        },
      },
      [],
    ],
  };
  test.for(Object.entries(answers))("Resources answers: %s", ([, [answer, expected, ended]]) => {
    const next = slotAnswered(open, "s1", answer, moment);
    expect(next).toMatchObject({ ...expected, start: null, seeks: work.seeks });
    expect(allocationsToEnd(next)).toEqual(ended);
    // To ask again would hear the same: only a person helps.
    expect(isContesting(next)).toBe(answer.kind !== "conflict" && ended.length === 0);
    // Who gave up does not hear it any more.
    const gone = settled(canceled(open, cause), []);
    expect(slotAnswered(gone, "s1", answer, moment)).toBe(gone);
  });
});

test("the same answer again changes nothing: sixty of them are not sixty records", () => {
  for (const answer of [
    { kind: "unavailable", reason: { code: "no-slot" } },
    { kind: "owner-ending", id: "s0" },
    { kind: "unknown" },
  ] as const) {
    const next = slotAnswered(askingSlot(due, "s1"), "s1", answer, moment);
    expect(slotAnswered(next, "s1", answer, moment)).toBe(next);
  }
});

test("an allocation in use, or that keeps what could not be saved, is never ended to make room", () => {
  const retained = { allocation: "allocation of r1", episode: null, cause };
  const kept = look(runEnded(running, head(1), over, { retained }));
  expect([kept.seeks, isContesting(kept)]).toEqual(["run", false]);
  const active = { kind: "owner-active", id: "allocation of r1" } as const;
  expect(allocationsToEnd(slotAnswered(askingSlot(kept, "s1"), "s1", active, moment))).toEqual([]);
});

test("the slot of a run is kept for it, and nothing else is asked for", () => {
  const next = slotAnswered(askingSlot(due, "s1"), "s1", { kind: "granted" }, moment);
  expect(next).toMatchObject({
    slot: null,
    start: { run: "r9", allocation: "s1", request: null, isRefused: false },
    currentRun: null,
    runs: [],
  });
  expect([isContesting(next), allocationsToEnd(next)]).toEqual([false, []]);
});

describe("the slot of an environment", () => {
  const offered = slotAnswered(askingSlot(needing, "s1"), "s1", { kind: "granted" }, moment);
  const offer = dueTo(offered, "execution") as Debt & { kind: "environment" };
  const ofRun = (work: Work) => {
    const { need, allocation } = knownRun(work, "r1");
    return { need, allocation, seeks: slotFor(work, []) };
  };

  test("is offered to the run, which may have it from then on", () => {
    expect(offer).toMatchObject({ run: "r1", need: "need-1", allocation: "s1" });
    expect(ofRun(offered)).toMatchObject({ need: "need-1", allocation: "s1" });
    expect([isContesting(offered), offered.start]).toEqual([false, null]);
  });

  test("is taken: it is of the run, and the need is over", () => {
    const next = environmentAnswered(offered, offer, true);
    expect(ofRun(next)).toEqual({ need: null, allocation: "s1", seeks: null });
    expect(next.debts.queue).toEqual([]);
    expect(environmentAnswered(next, offer, true)).toBe(next);
  });

  test("is not needed: it goes back, and no other one is offered for the same need", () => {
    const next = environmentAnswered(offered, offer, false);
    expect(ofRun(next)).toEqual({ need: null, allocation: null, seeks: null });
    expect(allocationsToEnd(next)).toEqual(["s1"]);
  });

  test("goes back once if the run lets go of it, and says another need, before it is known that it took it", () => {
    const later = environmentNeeded(environmentReleased(offered, head(3), "s1"), head(4), "need-2");
    const next = environmentAnswered(later, offer, true);
    expect(ofRun(next)).toEqual({ need: "need-2", allocation: null, seeks: "environment" });
    expect(allocationsToEnd(next)).toEqual(["s1"]);
  });

  test("goes back once if the run is over before it answers", () => {
    const last = runEnded(offered, head(3), { outcome: "ended", spent }, {});
    expect(allocationsToEnd(last)).toEqual(["s1"]);
    expect(dueTo(last, "execution")).toBeUndefined();
    for (const isTaken of [true, false])
      expect(environmentAnswered(last, offer, isTaken)).toBe(last);
  });
});

test("the slot asked for an environment does not serve the next run", () => {
  const next = runOver(askingSlot(needing, "s1"), "r1", over);
  expect([next.slot, allocationsToEnd(next)]).toEqual([null, ["s1"]]);
  expect(seeking(next, null)).toBe(next);
});
