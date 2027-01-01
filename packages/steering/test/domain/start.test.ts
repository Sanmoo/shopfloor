import { describe, expect, test } from "vitest";
import { isContesting } from "../../src/domain/work/contest.ts";
import { type Notice, settled } from "../../src/domain/work/due.ts";
import { evaluated } from "../../src/domain/work/evaluation.ts";
import { environmentNeeded, runEnded } from "../../src/domain/work/events.ts";
import type { RunRequest } from "../../src/domain/work/run.ts";
import {
  failing,
  notPrepared,
  requestLost,
  startAccepted,
  startAsked,
  startEnded,
  startRefused,
} from "../../src/domain/work/start.ts";
import { ended } from "../../src/domain/work/outcome.ts";
import { shownAs } from "../../src/domain/work/status.ts";
import {
  canceled,
  dueTo,
  interrupted,
  levelled,
  paid,
  registered,
  registering,
  resumed,
  runOver,
  type Work,
} from "../../src/domain/work/work.ts";
import { asked, newWork, nothingFound, over } from "../runs.ts";

const now = "2026-12-26T10:00:00.000Z";
const at = (time: string) => `2026-12-26T${time}.000Z`;
const cause = { code: "one", text: "one" };
const { minutes, costMicroUsd } = asked("r1");
const request: RunRequest = {
  run: "r1",
  unit: "u1",
  definition: "d",
  process: "standard",
  targets: [{ repository: "acme/a", name: "a" }],
  reserve: { minutes, costMicroUsd },
  allowedDestinations: [],
  allocation: "s1",
  files: [],
};
const look = (work: Work) => evaluated(work, nothingFound, { notices: [], now });
const due = look(newWork("github:1:7"));
const prepared: Work = {
  ...due,
  start: { run: "r1", allocation: "s1", request: null, isRefused: false },
};
const sent = startAsked(prepared, "r1", request);
const freed = [{ to: "resources", kind: "end-allocation", allocation: "s1" }];
/** Execution heard of the level. */
const told = (work: Work) => paid(work, dueTo(work, "execution")!);

test("from the moment in which it is asked for, the run is the current one, with all that is left", () => {
  expect(sent).toMatchObject({
    start: { run: "r1", request },
    currentRun: {
      run: "r1",
      level: "free",
      version: 0,
      reserve: { version: 1, ...request.reserve },
    },
    runs: [{ run: "r1", allocation: "s1", need: null, over: null }],
    seeks: null,
  });
  expect(startAccepted(sent, "r1")).toEqual({ ...sent, start: null });
});

describe("a start that does not hold any more", () => {
  const notice: Notice = { notice: "a1", code: "work-limit", who: "ticket", openedAt: now };
  const obstacles: Readonly<Record<string, (work: Work) => Work>> = {
    "somebody interrupted the Work": (work) => settled(interrupted(work, now), []),
    "the Work is being canceled": (work) => settled(canceled(work, cause), []),
    "a notice waits for a command": (work) => settled(work, [notice]),
    "nothing is left to spend": (work) =>
      settled({ ...work, limits: { minutes: 0, costMicroUsd: 0 } }, []),
    "the request is attended": (work) => settled({ ...work, isAttended: true }, []),
  };
  test.for(Object.entries(obstacles))(
    "%s: before it is asked for, it is as if nobody had prepared it",
    ([, step]) => {
      const next = step(prepared);
      expect(next).toMatchObject({ start: null, currentRun: null, runs: [], seeks: null });
      expect(next.debts.queue).toMatchObject(freed);
      expect(next.failed).toBeNull();
      // Whatever somebody answers later about it changes nothing.
      for (const late of [
        startAsked(next, "r1", request),
        startAccepted(next, "r1"),
        startEnded(next, "r1"),
        startRefused(next, "r1", { kind: "invalid" }, now),
        notPrepared(next, "r1", "register-unit", undefined, now),
        requestLost(next, "r1", now),
      ])
        expect(late).toBe(next);
    },
  );

  test("after it is asked for, it may have begun: it goes on until Execution says that it never will", () => {
    const next = settled(canceled(sent, cause), []);
    expect(next).toMatchObject({ start: { request }, currentRun: { level: "ended" } });
    expect(next.debts.queue).toEqual([]);
    const gone = startEnded(told(next), "r1");
    expect(gone).toMatchObject({ status: "ending", start: null, currentRun: null, runs: [] });
    expect(gone.debts.queue).toMatchObject(freed);
    expect(dueTo(gone, "execution")).toBeUndefined();
    // And if it had begun, it is one as any other.
    expect(startAccepted(next, "r1")).toMatchObject({ start: null, currentRun: { run: "r1" } });
  });
});

test("a run that asks for an environment before Execution answers the request keeps its slot, and goes out again", () => {
  const next = look(environmentNeeded(sent, { run: "r1", number: 1 }, "need-1"));
  expect(next).toMatchObject({ start: sent.start, seeks: "environment" });
  expect([isContesting(next), next.debts.queue]).toEqual([false, []]);
});

test("a run that is over before Execution answers the request leaves nothing on its way", () => {
  const failed = failing(sent, "read-change", undefined, now);
  const last = runEnded(failed, { run: "r1", number: 1 }, over, {});
  expect(last).toMatchObject({
    start: null,
    failed: null,
    currentRun: null,
    runs: [{ run: "r1", over }],
  });
  expect(startAccepted(last, "r1")).toBe(last);
  expect(runOver(sent, "r1", over).start).toBeNull();
});

test("a run that Execution refuses ends there first, for no late request to begin it", () => {
  const why = { kind: "invalid", reason: "o processo" };
  const refused = startRefused(sent, "r1", why, now);
  expect(refused.currentRun).toMatchObject({ level: "ended", version: 1, confirmed: 0 });
  expect(refused.debts.queue).toEqual([]);
  const failed = {
    step: "start-run",
    failures: 1,
    since: now,
    retryAt: at("10:01:00"),
    code: "invalid",
    reason: "o processo",
  };
  const gone = look(startEnded(told(refused), "r1"));
  expect(gone).toMatchObject({ failed, runs: [], currentRun: null, seeks: "run" });
  expect(gone.debts.queue).toMatchObject(freed);
  // One that was late did begin it: it ends, and nothing makes it free again.
  const begun = startAccepted(refused, "r1");
  expect(begun).toMatchObject({ start: null, failed });
  expect(levelled(begun)).toBe(begun);
  expect(resumed(interrupted(begun, now)).currentRun).toBe(begun.currentRun);
});

test("a request that Execution knows with another content waits for a person, and its run goes on", () => {
  const next = startRefused(sent, "r1", { kind: "conflict" }, now);
  expect(next).toEqual({
    ...sent,
    failed: {
      step: "start-run",
      failures: 1,
      since: now,
      retryAt: null,
      code: "conflict",
      reason: null,
    },
  });
});

test("each failure in a row waits longer, the slot goes back every time, and the first success forgets them", () => {
  const waits: (string | null)[] = [];
  let work = prepared;
  for (let index = 0; index < 6; index += 1) {
    const why = { kind: "name-taken" };
    const next = notPrepared(work, "r1", "register-unit", why, at(`10:00:0${index}`));
    expect(next).toMatchObject({ start: null, runs: [], seeks: "run" });
    expect(next.debts.queue).toMatchObject(freed);
    expect([isContesting(next), isContesting(paid(next, dueTo(next, "resources")!))]).toEqual([
      false,
      true,
    ]);
    waits.push(next.failed!.retryAt);
    work = { ...prepared, failed: next.failed };
  }
  expect(waits).toEqual(
    ["10:01:00", "10:02:01", "10:04:02", "10:08:03", "10:15:04", "10:15:05"].map(at),
  );
  expect(work.failed).toMatchObject({ failures: 6, since: now, code: "name-taken" });

  // Another step has its own count, and does not hide that this one works.
  const other = failing(work, "start-run", undefined, at("11:00:00"));
  expect(other.failed).toMatchObject({ failures: 1, since: at("11:00:00"), code: null });
  expect(registered(work, "b")).toMatchObject({ registration: "done", failed: null });
  expect(registered(other, "b").failed).toBe(other.failed);
  expect(startAccepted({ ...sent, failed: other.failed }, "r1").failed).toBeNull();
});

test("without the request that was captured, nothing begins, and nothing tries again alone", () => {
  const next = requestLost(prepared, "r1", now);
  expect(next).toMatchObject({ start: null, seeks: null, requestLostSince: now, failed: null });
  expect(next.debts.queue).toMatchObject(freed);
  expect(look(next).seeks).toBeNull();
  expect(shownAs(next, [], now)).toBe(next);
});

test("a Work does not end with a run on its way, nor before it is known whether Engineering has the unit", () => {
  const ending = (work: Work) => canceled(work, cause);
  expect(() => ended(ending(prepared), now)).toThrow("cannot end yet");
  expect(() => ended(ending(registering(due)), now)).toThrow("cannot end yet");
  const last = ended(ending(registered(registering(due), "b")), now);
  expect(dueTo(last, "engineering")).toMatchObject({ kind: "unit-ended" });
});
