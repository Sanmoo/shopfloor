import { sampleStop } from "@factory/execution/api-test/run-events";
import { expect, test } from "vitest";
import { stopOpened } from "../../src/domain/work/events.ts";
import { checkingAgain, passedStops, type Passing } from "../../src/domain/work/passing.ts";
import type { Stop } from "../../src/domain/work/run.ts";
import { dueTo, knownRun, paid, runAsked } from "../../src/domain/work/work.ts";
import { asked, newWork } from "../runs.ts";

const running = runAsked(newWork("github:1:7"), asked("r1"));
/** A publication that waits for these. */
const held = (...codes: readonly string[]): Stop => {
  const { stop, causes } = sampleStop("native-held");
  return { stop, causes: codes.map((code) => ({ ...causes[0]!, fact: { code, text: code } })) };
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
      causes: [
        { code: "native-held", fact: { code: "not-authorized", text: "" }, acts: ["grantAttempt"] },
      ],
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
