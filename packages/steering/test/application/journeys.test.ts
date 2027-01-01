import { describe, expect, test } from "vitest";
import { type Linked, linked } from "./linked.ts";

type Step = (place: Linked) => unknown;
/** What happens from outside. Between one step and the next, the loop does all that it can. */
type Journey = readonly Step[];

/** Each one with the minutes that the loop has after it. */
const minutesBetween = 2;
/** The first one from the label to the closed issue. */
const fromEndToEnd: Journey = [
  (place) => place.label(),
  (place) => place.publish(),
  (place) => place.merge(),
];

type Fall = { readonly writes: number } | { readonly call: number };
type Change = {
  /** The process falls after so many writes, or as soon as the other side did what the call of this number asks for. */
  readonly fall?: Fall;
  /** What somebody does before the next Controller starts. */
  readonly afterFall?: Step;
  /** While the answer to the call of this number is on its way. */
  readonly act?: { readonly call: number; readonly does: Step };
  /** GitHub shows each comment only in the third reading. */
  readonly isSlow?: boolean;
};

async function tell(journey: Journey, { fall, afterFall, act, isSlow }: Change = {}) {
  const place = await linked();
  const { calls, during, writes, tracker } = place;
  const allOf = Number.POSITIVE_INFINITY;
  writes.done = 0;
  writes.last = fall && "writes" in fall ? fall.writes : allOf;
  tracker.hiddenFor = isSlow ? 2 : 0;
  let acted = false;
  during.after = async () => {
    if (fall && "call" in fall && calls.length === fall.call) writes.last = writes.done;
    if (!act || calls.length !== act.call || acted) return;
    acted = true;
    await act.does(place);
    await place.rest();
  };
  for (const step of journey) {
    await step(place);
    await place.go(minutesBetween, () => void afterFall?.(place));
    place.expectSound();
  }
  // What GitHub does not show yet is looked for again.
  for (let minutes = 0; minutes < 12 && place.isWaiting(); minutes += 1) await place.go(1);
  await place.expectOver();
  expect(place.issue.labels).toEqual([]);
  return place;
}

const upTo = (count: number) => Array.from({ length: count }, (_, index) => index + 1);
/** Where each technique strikes, as the journey is when nothing goes wrong. */
async function pointsOf(journey: Journey) {
  const { calls, writes, isReading } = await tell(journey);
  const all = upTo(calls.length);
  return {
    writes: upTo(writes.done).map((count): Fall => ({ writes: count - 1 })),
    acting: all.filter((call) => !isReading(calls[call - 1]!)).map((call): Fall => ({ call })),
    calls: all.map((call) => ({ call, name: calls[call - 1]!.name })),
  };
}

describe("from the label to the closed issue", async () => {
  const journey = fromEndToEnd;
  const { writes, acting, calls } = await pointsOf(journey);
  const falls = [...writes, ...acting];
  const outcomesOf = ({ works }: Linked) => works().map(({ work }) => work.outcome!.kind);

  test("nothing goes wrong: the team reads the claim, and nothing else", async () => {
    const place = await tell(journey);
    expect(outcomesOf(place)).toEqual(["delivered"]);
    expect(place.issue.comments).toHaveLength(1);
    // Otherwise the falls below would not be all of them.
    expect([writes.length > 30, acting.length > 10, calls.length > 60]).toEqual([true, true, true]);
  });

  test.for(falls)("a fall after %o changes nothing", async (fall) => {
    const place = await tell(journey, { fall });
    expect(outcomesOf(place)).toEqual(["delivered"]);
    expect(place.execution.workRuns.runs.size).toBe(1);
  });

  test.for(acting)("a fall after %o, and a comment that takes long to appear", async (fall) => {
    expect(outcomesOf(await tell(journey, { fall, isSlow: true }))).toEqual(["delivered"]);
  });

  /** No run of the unit begins after it was recorded, and the one that goes on is told to end. */
  const cancel: Step = ({ cancel: give, execution, during, calls: asked }) => {
    const before = new Set(execution.workRuns.runs.keys());
    const from = asked.length;
    const unit = give();
    if (unit === undefined) return;
    const { after } = during;
    during.after = async (call) => {
      await after(call);
      const begun = [...execution.workRuns.runs].filter(([run]) => !before.has(run));
      // The one that was asked for before the cancellation may still get there.
      if (asked.length > from) expect(begun.length).toBeLessThanOrEqual(0);
    };
  };

  test.for(falls)("a fall after %o, and the team cancels before the next start", async (fall) => {
    const place = await tell(journey, { fall, afterFall: cancel });
    expect(outcomesOf(place)).toHaveLength(1);
  });

  test.for(calls)("the team cancels during the call $call, of $name", async ({ call }) => {
    const place = await tell(journey, { act: { call, does: cancel } });
    expect(outcomesOf(place)).toHaveLength(1);
  });

  test.for(calls)("the label goes away during the call $call, of $name", async ({ call }) => {
    const unlabel: Step = async ({ issue, look }) => {
      issue.labels = [];
      await look();
    };
    const place = await tell(journey, { act: { call, does: unlabel } });
    // Without a label, nobody enters. With one that came back, nobody put it again.
    expect(outcomesOf(place).length).toBeLessThanOrEqual(1);
  });
});
