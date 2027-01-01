import { sampleStop } from "@factory/execution/api-test/run-events";
import { describe, expect, test } from "vitest";
import {
  environmentNeeded,
  environmentReleased,
  type EventHead,
  runEnded,
  stopOpened,
  stopResolved,
} from "../../src/domain/work/events.ts";
import {
  canceled,
  interrupted,
  knownRun,
  runAsked,
  runOver,
  type Work,
} from "../../src/domain/work/work.ts";
import { asked, newWork, over, spent } from "../runs.ts";

const now = "2026-12-26T10:00:00.000Z";
const cause = { code: "label-removed", text: "one" };
const [atRisk, noAttempt] = [sampleStop("not-preserved"), sampleStop("attempts-exhausted")];
const show = [{ kind: "alerts", alerts: ["O teste de carga não rodou."] }] as const;
const end = { outcome: "needsIntervention", show } as const;
const retained = {
  allocation: "allocation of r1",
  episode: null,
  cause: { code: "sandbox-silent", text: "o ambiente não responde" },
};

const head = (number: number): EventHead => ({ run: "r1", number });
/** It stopped, and asked for an environment. */
const stopped = environmentNeeded(
  stopOpened(runAsked(newWork("github:1:7"), asked("r1")), head(1), noAttempt),
  head(2),
  "need-1",
);
const quiet = (work: Work): Work => ({ ...work, debts: { ...work.debts, queue: [] } });
const isOver = quiet(runOver(stopped, "r1", over));

const situations: Readonly<Record<"current" | "over", readonly (readonly [string, Work])[]>> = {
  current: [
    ["active", quiet(stopped)],
    ["interrupted", quiet(interrupted(stopped, now))],
    ["ending", quiet(canceled(stopped, cause))],
  ],
  over: [
    ["active, without another run", isOver],
    ["active, with another run", runAsked(isOver, asked("r2"))],
    ["ending", canceled(isOver, cause)],
  ],
};

const events = {
  stopOpened: (work: Work, at: EventHead) => stopOpened(work, at, atRisk),
  stopResolved: (work: Work, at: EventHead) => stopResolved(work, at, noAttempt.stop),
  environmentNeeded: (work: Work, at: EventHead) => environmentNeeded(work, at, "need-2"),
  environmentReleased: (work: Work, at: EventHead) =>
    environmentReleased(work, at, "allocation of r1"),
  concluded: (work: Work, at: EventHead) =>
    runEnded(work, at, { outcome: "concluded", spent }, { end }),
  ended: (work: Work, at: EventHead) => runEnded(work, at, over, { retained: null }),
  "ended, with something that could not be saved": (work: Work, at: EventHead) =>
    runEnded(work, at, over, { retained }),
};
type Name = keyof typeof events;

const toResources = { to: "resources", kind: "end-allocation", allocation: "allocation of r1" };
const last = { stops: [], need: null };
/** What changes in the run, besides the number, and what comes to be owed. */
const table: readonly (readonly ["current" | "over", Name, object, readonly object[]])[] = [
  [
    "current",
    "stopOpened",
    {
      stops: [
        { stop: noAttempt, act: null },
        { stop: atRisk, act: null },
      ],
    },
    [],
  ],
  ["current", "stopResolved", { stops: [] }, []],
  ["current", "environmentNeeded", { need: "need-2" }, []],
  ["current", "environmentReleased", { allocation: null }, [toResources]],
  [
    "current",
    "concluded",
    {
      ...last,
      allocation: null,
      over: { outcome: "concluded", spent },
      ending: { end, retained: null },
    },
    [toResources],
  ],
  [
    "current",
    "ended",
    { ...last, allocation: null, over, ending: { end: null, retained: null } },
    [toResources],
  ],
  [
    "current",
    "ended, with something that could not be saved",
    { ...last, allocation: null, over, ending: { end: null, retained } },
    [toResources],
  ],
  // `setLevel` answered before that it was over: the events of before still come.
  ["over", "stopOpened", {}, []],
  ["over", "stopResolved", {}, []],
  ["over", "environmentNeeded", {}, []],
  ["over", "environmentReleased", { allocation: null }, [toResources]],
  ["over", "concluded", { allocation: null, ending: { end, retained: null } }, [toResources]],
  ["over", "ended", { allocation: null, ending: { end: null, retained: null } }, [toResources]],
  [
    "over",
    "ended, with something that could not be saved",
    { allocation: null, ending: { end: null, retained } },
    [toResources],
  ],
];

const isLast = (name: Name) => name.startsWith("ended") || name === "concluded";

describe.for(table)("of the %s run, %s", ([which, name, change, owed]) => {
  test.for(situations[which])("in a Work that is %s", ([, work]) => {
    const next = events[name](work, head(7));
    expect(knownRun(next, "r1")).toEqual({ ...knownRun(work, "r1"), heard: 7, ...change });
    expect(next.debts.queue).toMatchObject(owed);
    const isClosed = which === "current" && isLast(name);
    expect(next).toEqual({
      ...work,
      currentRun: isClosed ? null : work.currentRun,
      isAttended: isClosed && name === "concluded",
      runs: next.runs,
      debts: next.debts,
    });
    expect(next.runs.slice(1)).toEqual(work.runs.slice(1));

    // Again, or one of before that comes late.
    for (const number of [7, 6]) expect(events[name](next, head(number))).toBe(next);
  });
});

test("the number is of each run: the first event of the next one is new, and the ones of before are not", () => {
  const next = runAsked(runEnded(stopped, head(9), over, {}), asked("r2"));
  const first = stopOpened(next, { run: "r2", number: 1 }, atRisk);
  expect(knownRun(first, "r2").stops).toMatchObject([{ stop: atRisk }]);
  expect(stopOpened(first, head(1), noAttempt)).toBe(first);
  expect(() => stopOpened(first, { run: "r3", number: 1 }, atRisk)).toThrow("was never asked for");
});

test("a stop that changes keeps its place and its act", () => {
  const both = stopOpened(stopped, head(3), atRisk);
  const { stops } = knownRun(both, "r1");
  const known = stops.map((each) => ({ ...each, act: `act of ${each.stop.stop}` }));
  const checked = { ...both, runs: [{ ...knownRun(both, "r1"), stops: known }] };
  const changed = { ...noAttempt, causes: [...noAttempt.causes, ...atRisk.causes] };
  const next = stopOpened(checked, head(4), changed);
  expect(knownRun(next, "r1").stops).toEqual([{ ...known[0], stop: changed }, known[1]]);
});

test("another allocation that is released does not take the one in use away", () => {
  const next = environmentReleased(stopped, head(3), "older");
  expect(knownRun(next, "r1").allocation).toBe("allocation of r1");
  expect(next.debts.queue).toContainEqual({
    to: "resources",
    kind: "end-allocation",
    allocation: "older",
    number: 1,
  });
});
