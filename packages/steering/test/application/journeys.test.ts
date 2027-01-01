import { sampleStop } from "@factory/execution/api-test/run-events";
import { describe, expect, test } from "vitest";
import { label } from "./installation.ts";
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
/** Stopped in the middle, and resumed: the slot goes back, and it asks for another one. */
const stoppedAndResumed: Journey = [
  (place) => place.label(),
  (place) => place.give("interrupt"),
  (place) => place.give("resume"),
  (place) => place.publish(),
  (place) => place.merge(),
];
/** Its activity gets to the limit, and somebody gives it more time. */
const limitReached: Journey = [
  (place) => place.label(),
  (place) => place.stop(sampleStop("time-exhausted")),
  (place) => place.give("a1 resume minutes 120"),
  (place) => place.publish(),
  (place) => place.merge(),
];
/** With the code that the team read, if there is still something to give up. */
const accept: Step = ({ give, kept, isAtRisk }) => {
  const shown = [...kept.replies.values()].findLast(
    (reply) => reply.kind === "refused" && reply.code === "discard-to-confirm",
  ) as { readonly next: string } | undefined;
  return isAtRisk() && shown && give(shown.next.replace("factory ticket 'acme/a#41' ", ""));
};
/** Whoever canceled it left that there. */
const giveUpTheRest: Journey = [(place) => place.isAtRisk() && place.give("w1 discard"), accept];
/** What its agent did cannot be saved, and the team gives it up: after the end, and before it. */
const givenUpAfterEnd: Journey = [
  (place) => place.label(),
  (place) => place.openRun() && place.fail(),
  (place) => place.cancel(),
  (place) => place.give("w1 discard"),
  accept,
  ...giveUpTheRest,
];
const givenUp: Journey = [
  (place) => place.label(),
  (place) => place.openRun() && place.fail(),
  (place) => place.give("a1 discard"),
  accept,
  ...giveUpTheRest,
  (place) => place.publish(),
  (place) => place.merge(),
];
/** It can be saved after the end, and the team asks for that. */
const savedAfterEnd: Journey = [
  (place) => place.label(),
  (place) => place.openRun() && place.fail(),
  (place) => place.cancel(),
  (place) => {
    place.mend();
    return place.give("check");
  },
];
/** The first Work is canceled with its pull request open. The label comes back, and another Work only begins when somebody closes it. */
const secondCycle: Journey = [
  (place) => place.label(),
  (place) => place.publish(),
  (place) => place.cancel(),
  (place) => place.label(),
  // Whoever merged it, or canceled another one, was faster.
  (place) => {
    if (place.works().length === 1 && place.merged.size === 0) place.show(1, { kind: "closed" });
  },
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
  /** The ones that the ticket has in the end. */
  readonly labels?: readonly string[];
};

async function tell(journey: Journey, { fall, afterFall, act, isSlow, labels = [] }: Change = {}) {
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
  /** How many writes and calls there were before each step, and in all. */
  const before = [];
  for (const step of journey) {
    before.push({ writes: writes.done, calls: calls.length });
    await step(place);
    await place.go(minutesBetween, async () => {
      await place.expectTold();
      await afterFall?.(place);
    });
    place.expectSound();
    await place.expectTold();
  }
  // What GitHub does not show yet is looked for again.
  for (let minutes = 0; minutes < 12 && place.isWaiting(); minutes += 1) await place.go(1);
  await place.expectOver();
  expect(place.issue.labels).toEqual(labels);
  before.push({ writes: writes.done, calls: calls.length });
  return { ...place, before };
}

const between = (first: number, last: number) =>
  Array.from({ length: last - first }, (_, index) => first + index + 1);
/** Where each technique strikes, as the journey is when nothing goes wrong: in these steps, if the others are the ones of another journey. */
async function pointsOf(journey: Journey, [first, last] = [0, journey.length]) {
  const { calls, before, isReading } = await tell(journey);
  const [from, to] = [before[first]!, before[last]!];
  const all = between(from.calls, to.calls);
  return {
    writes: between(from.writes, to.writes).map((count): Fall => ({ writes: count - 1 })),
    acting: all.filter((call) => !isReading(calls[call - 1]!)).map((call): Fall => ({ call })),
    calls: all.map((call) => ({ call, name: calls[call - 1]!.name })),
  };
}

const outcomesOf = ({ works }: Linked) => works().map(({ work }) => work.outcome!.kind);

/** No run of the unit begins after it was recorded, and the one that goes on is told to end. */
const cancel: Step = async ({ cancel: give, works, execution, during, calls }) => {
  const before = new Set(execution.workRuns.runs.keys());
  const from = calls.length;
  const { kind } = await give();
  if (kind !== "accepted" && kind !== "pending") return;
  const { unit } = works().at(-1)!;
  const { after } = during;
  during.after = async (call) => {
    await after(call);
    const begun = [...execution.workRuns.runs].filter(
      ([run, { request }]) => !before.has(run) && request.unit === unit,
    );
    // The one that was asked for before the cancellation may still get there.
    if (calls.length > from) expect(begun.length).toBeLessThanOrEqual(0);
  };
};

describe("from the label to the closed issue", async () => {
  const journey = fromEndToEnd;
  const { writes, acting, calls } = await pointsOf(journey);
  const falls = [...writes, ...acting];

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

describe("stopped in the middle, and resumed", async () => {
  const journey = stoppedAndResumed;
  const { writes, acting, calls } = await pointsOf(journey, [1, 3]);

  test.for([{}, ...[...writes, ...acting].map((fall) => ({ fall }))])(
    "one run, which goes on with another slot, and is delivered: %o",
    async (change) => {
      const place = await tell(journey, change);
      expect(outcomesOf(place)).toEqual(["delivered"]);
      expect(place.execution.workRuns.runs.size).toBe(1);
      const slots = place.calls.filter(({ name }) => name === "slots.request");
      expect(new Set(slots.map(({ request }) => request["id"])).size).toBe(2);
    },
  );

  test.for(calls)("the team cancels during the call $call, of $name", async ({ call }) => {
    const place = await tell(journey, { act: { call, does: cancel } });
    expect(outcomesOf(place)).toHaveLength(1);
  });
});

describe("stopped by a limit, and resumed with another one", async () => {
  const journey = limitReached;
  const { writes, acting, calls } = await pointsOf(journey, [1, 3]);

  test.for([{}, ...[...writes, ...acting].map((fall) => ({ fall }))])(
    "the limit changes once, and the same attempt goes on: %o",
    async (change) => {
      const place = await tell(journey, change);
      expect(outcomesOf(place)).toEqual(["delivered"]);
      expect(place.execution.workRuns.runs.size).toBe(1);
      const [run] = place.execution.workRuns.runs.keys();
      const { limits } = place.execution.stopActs.runs.get(run!)!;
      expect(limits).toMatchObject({ attempts: 3 });
      const replies = [...place.kept.replies.values()];
      expect(replies).toMatchObject([{ kind: "accepted" }]);
      // After a fall, the run may already be over when somebody says it.
      expect(replies[0]!.text).toMatch(
        /^a1 resolvido: limite de tempo de 90 para 120 minutos\. Estado: (em execução|espera a revisão do PR)\.$/,
      );
    },
  );

  test.for(calls)("the team cancels during the call $call, of $name", async ({ call }) => {
    const place = await tell(journey, { act: { call, does: cancel } });
    expect(outcomesOf(place)).toHaveLength(1);
  });
});

describe("what its agent did could not be saved", async () => {
  const lossesOf = ({ engineering, works }: Linked) => {
    const change = engineering.changeSituation.kept.get(works()[0]!.unit);
    return change === "unreadable" ? [] : (change?.losses ?? []);
  };
  const stages = [
    { how: "after the end", journey: givenUpAfterEnd, steps: [3, 5], outcome: "canceled" },
    { how: "before it", journey: givenUp, steps: [2, 4], outcome: "delivered" },
  ] as const;
  const all = await Promise.all(
    stages.map(async ({ steps, ...stage }) => ({
      ...stage,
      points: await pointsOf(stage.journey, [...steps]),
    })),
  );

  test.for(
    all.flatMap(({ points: { writes, acting }, ...stage }) =>
      [{}, ...[...writes, ...acting].map((fall) => ({ fall }))].map((change) => ({
        ...stage,
        change,
      })),
    ),
  )("given up $how, it is lost once, and nothing keeps the slot: $change", async (stage) => {
    const { journey, change, outcome } = stage;
    const place = await tell(journey, change);
    expect(outcomesOf(place)).toEqual([outcome]);
    expect(lossesOf(place)).toHaveLength(1);
    const replies = [...place.kept.replies.values()].map(({ text }) => text);
    expect(replies.filter((text) => text.includes("Perda aceita"))).toHaveLength(1);
    expect(place.works()[0]!.work.discards).toMatchObject([{ by: "ana", episode: "e1" }]);
  });

  const { calls } = all.find(({ how }) => how === "before it")!.points;
  test.for(calls)("given up, and the team cancels during the call $call, of $name", async (on) => {
    const place = await tell(givenUp, { act: { call: on.call, does: cancel } });
    expect(outcomesOf(place)).toHaveLength(1);
    expect(lossesOf(place)).toHaveLength(place.works()[0]!.work.discards.length);
  });
});

describe("what its agent did is saved after the end", async () => {
  const { writes, acting } = await pointsOf(savedAfterEnd, [3, 4]);

  test.for([...writes, ...acting])("a fall after %o: one more try, and not two", async (fall) => {
    const place = await tell(savedAfterEnd, { fall });
    expect(place.engineering.changeActs.asked).toEqual(["e1"]);
    expect([...place.kept.replies.values()].at(-1)).toEqual({
      kind: "accepted",
      text: "O que w1 deixou por guardar: o progresso foi guardado.",
    });
  });
});

describe("canceled, and with the label again", async () => {
  const journey = secondCycle;
  const { writes, acting, calls } = await pointsOf(journey, [2, 5]);
  const { calls: untilClosed } = await pointsOf(journey, [2, 4]);

  test.for([{}, ...[...writes, ...acting].map((fall) => ({ fall }))])(
    "another Work begins only when the first pull request is closed: %o",
    async (change) => {
      expect(outcomesOf(await tell(journey, change))).toEqual(["canceled", "delivered"]);
    },
  );

  test.for(calls)("the team cancels during the call $call, of $name", async ({ call }) => {
    const place = await tell(journey, { act: { call, does: cancel } });
    expect(outcomesOf(place).length).toBeGreaterThan(0);
  });

  test.for(untilClosed)(
    "somebody merges the first one during the call $call, of $name",
    async ({ call }) => {
      // The label that came back stays: the ticket was already delivered.
      const act = { call, does: (place: Linked) => place.merge() };
      const place = await tell(journey, { act, labels: [label] });
      expect(outcomesOf(place)).toEqual(["delivered"]);
    },
  );
});
