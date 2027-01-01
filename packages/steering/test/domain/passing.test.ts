import { sampleStop } from "@factory/execution/api-test/run-events";
import { expect, test } from "vitest";
import { heldText } from "../../src/domain/texts/status.ts";
import { stopOpened } from "../../src/domain/work/events.ts";
import { checkingAgain, passedStops, type Passing } from "../../src/domain/work/passing.ts";
import type { Stop } from "../../src/domain/work/run.ts";
import { shownAs } from "../../src/domain/work/status.ts";
import { dueTo, knownRun, paid, runAsked, type Work } from "../../src/domain/work/work.ts";
import { asked, newWork } from "../runs.ts";

const running = runAsked(newWork("github:1:7"), asked("r1"));
/** A publication that waits for these. */
const held = (...codes: readonly string[]): Stop => {
  const { causes, ...others } = sampleStop("native-held");
  return {
    ...others,
    causes: codes.map((code) => ({ ...causes[0]!, fact: { code, text: code } })),
  };
};
const stoppedBy = (stop: Stop) => stopOpened(running, { run: "r1", number: 1 }, stop);

test.for<[string, Stop, readonly (keyof Passing)[] | null]>([
  ["not-authorized", held("not-authorized"), ["isAuthorized"]],
  ["authorization-inconclusive", held("authorization-inconclusive"), ["isAuthorized"]],
  ["operating-condition", held("operating-condition"), ["mayAct"]],
  ["two of them", held("not-authorized", "operating-condition"), ["isAuthorized", "mayAct"]],
  [
    "one, and another that waits for the team",
    held("branch-name-taken", "not-authorized"),
    ["isAuthorized"],
  ],
  ["one that waits for the team", held("branch-name-taken"), null],
  [
    "one that nobody may check again",
    {
      ...held(),
      causes: held("not-authorized").causes.map((cause) => ({ ...cause, acts: ["grantAttempt"] })),
    },
    null,
  ],
])("a stop goes on by itself when what holds it passed: %s", ([, stop, waits]) => {
  const work = stoppedBy(stop);
  for (const isAuthorized of [false, true])
    for (const mayAct of [false, true]) {
      const now = { isAuthorized, mayAct };
      const hasPassed = waits !== null && waits.every((wait) => now[wait]);
      expect(passedStops(work, now)).toEqual(hasPassed ? [stop.stop] : []);
    }
});

const person = "parado, espera uma pessoa";
test.for<[string, Stop, text: string]>([
  ["the Installation stops", held("operating-condition"), heldText],
  ["nobody can read the ticket", held("authorization-inconclusive", "not-authorized"), heldText],
  ["the team has something to do too", held("not-authorized", "branch-name-taken"), person],
  ["the team may have, and nobody knows of the stop yet", held(), person],
])("nobody is waited for when what stopped it passes by itself: %s", ([, stop, text]) => {
  const now = "2026-12-26T10:00:00.000Z";
  const shownIn = (work: Work) => {
    const { seen, ...run } = work.currentRun!;
    const runs = work.runs.map((each) => ({ ...each, allocation: null }));
    const currentRun = { ...run, seen: { ...seen, doing: "stopped" as const } };
    return shownAs({ ...work, runs, currentRun }, [], now).shown.text;
  };
  const work = stop.causes.length === 0 ? running : stoppedBy(stop);
  expect(shownIn(work)).toBe(text);
  // It is checked again on its own. If that does not solve it, nobody else tries.
  const checked = checkingAgain(work, { isAuthorized: true, mayAct: true }, () => "act1");
  expect(shownIn(checked)).toBe(text);
  const due = dueTo(checked, "execution");
  expect(shownIn(due ? paid(checked, due) : checked)).toBe(person);
});

test("each stop is checked again only once, with the act that is recorded in it, also if it changes", () => {
  const now = { isAuthorized: true, mayAct: true };
  const checked = checkingAgain(stoppedBy(held("not-authorized")), now, () => "act1");
  const { stop } = held();
  expect(knownRun(checked, "r1").stops).toMatchObject([{ act: "act1" }]);
  const due = dueTo(checked, "execution")!;
  expect(due).toMatchObject({ kind: "check-again", run: "r1", stop, act: "act1" });

  const again = stopOpened(
    paid(checked, due),
    { run: "r1", number: 2 },
    held("operating-condition"),
  );
  expect(checkingAgain(again, now, () => "act2")).toBe(again);
  expect(passedStops(newWork("github:1:7"), now)).toEqual([]);
});
