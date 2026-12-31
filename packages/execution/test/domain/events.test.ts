import { describe, expect, test } from "vitest";
import { sampleStop } from "../../api-test/run-events.ts";
import type { StopCode } from "../../src/api/types.ts";
import { noteSituation } from "../../src/domain/cessation.ts";
import { confirmed, nextOwed, owe, oweStops } from "../../src/domain/events.ts";
import type { Run } from "../../src/domain/run.ts";
import { resolveCauses, showLimits, stopForDefect, stopForRisk } from "../../src/domain/stops.ts";
import { occurrence, sandbox } from "../invocation.ts";
import { started } from "../started.ts";
import { stopFor } from "../stops.ts";

const at = "2026-12-30T10:00:00.000Z";
const later = "2026-12-30T10:05:00.000Z";
const momentOf = (id: string) => ({ now: at, newId: () => id });
const run: Run = {
  ...started,
  allocation: "a1",
  sandbox: sandbox(),
  occurrences: [occurrence({ attempt: 3 })],
};
const stopped = (codes: readonly StopCode[], from = run) => stopFor(from, codes, momentOf("p1"));
/** What comes to be owed when `before` becomes `after`. */
const told = (before: Run, after: Run) => oweStops(after, before.stops, () => later).owed;
const released = (allocation: string) => ({ kind: "environment-released", allocation }) as const;

describe("what became of a stop is owed to the requester", () => {
  test("it opened: with the instant in which it did", () => {
    const after = stopped(["failed"]);
    expect(told(run, after)).toEqual([
      { number: 1, at, owedTo: ["steering"], kind: "stop-opened", stop: after.stops[0] },
    ]);
  });

  test("the sandbox of the work at risk is gone, and it was the last attempt: another cause enters the same stop", () => {
    const before = stopped(["not-preserved"]);
    const after = noteSituation(before, "sb1", "ceased", momentOf("another"));
    expect(after.stops).toMatchObject([
      { stop: "p1", causes: [{ code: "not-preserved" }, { code: "attempts-exhausted" }] },
    ]);
    expect(told(before, after)).toMatchObject([
      { at: later, kind: "stop-opened", stop: after.stops[0] },
    ]);
  });

  test.each<[string, (before: Run) => Run]>([
    ["one cause goes out", (each) => resolveCauses(each, "p1", ({ code }) => code === "failed")],
    [
      "one says something else",
      (each) => {
        const { risk } = stopped(["not-preserved"]).stops[0]!.causes[0]!.details as never;
        return stopForRisk(
          each,
          "0",
          { ...(risk as object), episode: null } as never,
          momentOf("p2"),
        );
      },
    ],
    [
      "the limit is another one",
      (each) =>
        showLimits({
          ...each,
          occurrences: [occurrence({ limits: { attempts: 3, minutes: 120, costMicroUsd: 1 } })],
        }),
    ],
  ])("%s: the same stop, as it is now", (_name, change) => {
    const before = stopped(["not-preserved", "failed", "time-exhausted"]);
    const after = change(before);
    expect(told(before, after)).toEqual([
      { number: 1, at: later, owedTo: ["steering"], kind: "stop-opened", stop: after.stops[0] },
    ]);
  });

  test("it is over, and another one opens in the same change: first the end", () => {
    const before = stopped(["failed", "queue-exhausted"]);
    const over = resolveCauses(before, "p1", () => true);
    const after = stopFor(over, ["not-preserved"], momentOf("p2"));
    expect(told(before, after)).toMatchObject([
      { number: 1, at: later, kind: "stop-resolved", stop: "p1" },
      { number: 2, kind: "stop-opened", stop: { stop: "p2" } },
    ]);
  });

  test("nothing changed, or only how many times the defect repeated: nobody hears of it", () => {
    const before = stopped(["internal-failure", "not-preserved"]);
    const failed = { operation: "accept-result", times: 7 } as const;
    const after = stopForDefect(before, "0", failed, momentOf("p2"));
    expect(after.stops[0]!.causes[0]!.details).toMatchObject({ times: 7 });
    expect(told(before, after)).toEqual([]);
    expect(told(before, { ...before, allocation: null })).toEqual([]);
  });

  test("the run is over: its end was the last thing to hear", () => {
    const before: Run = { ...stopped(["failed"]), outcome: "ended" };
    expect(
      told(
        before,
        resolveCauses(before, "p1", () => true),
      ),
    ).toEqual([]);
  });
});

test("Engineering only hears of the end, and nobody waits for the other one", () => {
  const spent = { seconds: 1, costMicroUsd: 1, unknownMessages: 0 };
  const before = owe(owe(run, at, released("a1")), at, released("a2"));
  const over = owe(before, later, { kind: "ended", spent, retained: null });
  expect(over.lastEvent).toBe(3);
  expect(nextOwed(before, "engineering")).toBeUndefined();
  expect(nextOwed(over, "engineering")).toMatchObject({ number: 3, at: later });
  expect(nextOwed(over, "steering")).toMatchObject({ number: 1, allocation: "a1" });
  const one = confirmed(over, "steering", 1);
  expect(nextOwed(one, "steering")).toMatchObject({ number: 2, allocation: "a2" });
  expect(confirmed(one, "engineering", 3).owed).toMatchObject([
    { number: 2 },
    { number: 3, owedTo: ["steering"] },
  ]);
  // The numbers go on from the last one, also when nothing is owed.
  const heard = confirmed(owe(run, at, released("a1")), "steering", 1);
  expect(heard.owed).toEqual([]);
  expect(owe(heard, at, released("a2")).owed).toMatchObject([{ number: 2 }]);
});

/** The parts that depend on what happened are of each sample. */
const formOf = (stop: ReturnType<typeof sampleStop>) => ({
  isOfRun: stop.position === null && stop.step === null,
  causes: stop.causes.map(({ code, acts, attempts, spent, limits }) => ({
    code,
    acts,
    says: [attempts, spent, limits].map((each) => each !== null),
  })),
});
test.each<StopCode>([
  "attempts-exhausted",
  "failed",
  "output-invalid",
  "preparation-blocked",
  "process-unreadable",
  "queue-exhausted",
  "access-blocked",
  "time-exhausted",
  "cost-exhausted",
  "reserve-exhausted",
  "not-preserved",
  "native-held",
  "native-refused",
  "native-unresolved",
  "internal-failure",
  "condition-without-value",
])("%s: the sample for the ones who hear of it is what opens here", (code) => {
  const [stop] = stopped([code]).stops;
  expect(formOf(sampleStop(code))).toEqual(formOf(stop!));
});
