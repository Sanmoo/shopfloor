import { describe, expect, test, vi } from "vitest";
import { type Outcome, sampleOutcomes } from "../../api-test/publish-activity.ts";
import type { PublishAnswer } from "../../src/api/publish-activity.ts";
import type { Run } from "../../src/domain/run.ts";
import { stopFor } from "../stops.ts";
import type { Conducted } from "./conducting.ts";
import { broken, follow } from "./courses.ts";
import { start } from "./preparing.ts";
import { publishable, publishing } from "./publishing.ts";

const occurrenceOf = ({ run }: Conducted) => run().occurrences[1]!;
const answerOf = (engine: Conducted) => occurrenceOf(engine).publication!.answer;
const activity = { unit: "u1", run: "r1", position: "2", attempt: 1 };
const inAttempt = { attempt: 1, isAttemptOpen: true };
/** What was asked of Engineering, in order. */
const asked = ({ calls }: Conducted) => calls.filter((call) => /^(request|state)/.test(call));
const asking = async (change?: Partial<Run>) => {
  const engine = publishing(change);
  await engine.until(() => answerOf(engine) !== null);
  return engine;
};
/** Engineering came to that answer, and tells it. */
async function tell(engine: Conducted, outcome: Outcome): Promise<PublishAnswer> {
  const { attempt } = occurrenceOf(engine);
  const answer = engine.publishing.change({ ...activity, attempt }, outcome);
  await engine.controller().nativeAnswers.published({ ...activity, attempt, answer });
  await engine.pass(1);
  return answer;
}

test("it is asked for once, with what was resolved, and without any environment", async () => {
  const engine = await asking({ ...publishable(), allocation: null });
  await engine.pass(600);
  expect(engine.publishing.requests).toEqual([
    {
      ...activity,
      request: 1,
      version: "c2",
      title: "A title",
      body: "A body",
      show: [{ kind: "alerts", alerts: ["Look."] }],
    },
  ]);
  expect(asked(engine)).toEqual(["request 1/1"]);
  expect(engine.run()).toMatchObject({ need: null, sandbox: null, environmentEvents: [] });
  expect(engine.failures).toEqual([]);
});

describe("another Controller", () => {
  test("nobody got the request: the same one, with the same number", async () => {
    const engine = publishing(publishable({ request: 1, phase: "asked" }, inAttempt));
    await engine.until(() => answerOf(engine) !== null);
    await engine.pass(600);
    expect(asked(engine)).toEqual(["state 1", "request 1/1"]);
    expect(occurrenceOf(engine)).toMatchObject({ attempt: 1, publication: { request: 1 } });
  });

  test("the request arrived, and its answer was lost: nothing is asked for again", async () => {
    const engine = publishing(publishable({ request: 1, phase: "asked" }, inAttempt));
    const { version, title, body, show } = occurrenceOf(engine).publication!;
    await engine.publishing.request({ ...activity, request: 1, version, title, body, show });
    engine.publishing.change(activity, sampleOutcomes.done);
    await follow(engine);
    expect(asked(engine)).toEqual(["state 1"]);
    expect(engine.publishing.requests).toHaveLength(1);
  });

  test("somebody asked again about what was held, and nobody got it: the last answer is not of this request", async () => {
    const engine = await asking();
    const held = await tell(engine, sampleOutcomes.held);
    engine.publishing.request = async () => await new Promise(() => undefined);
    await engine.resolveStops();
    await engine.until(() => occurrenceOf(engine).publication!.phase === "asked");
    const requests: number[] = [];
    engine.publishing.request = async ({ request }) => {
      requests.push(request);
      return engine.publishing.change(activity, sampleOutcomes["under-way"]);
    };
    await engine.restart();
    await engine.until(() => answerOf(engine)!.number > held.number);
    expect(requests).toEqual([2]);
    expect(asked(engine)).toEqual(["request 1/1", "request 1/2", "state 1", "request 1/2"]);
  });

  test.each(["under-way", "uncertain", "unresolved", "held"] as const)(
    "%s: asked once in each start, and what it became is taken",
    async (kind) => {
      const engine = await asking();
      if (kind !== "under-way") await tell(engine, sampleOutcomes[kind]);
      await engine.restart();
      await engine.pass(600);
      expect(asked(engine)).toEqual(["request 1/1", "state 1"]);
      engine.publishing.change(activity, sampleOutcomes.done);
      await engine.restart();
      await engine.pass(1);
      expect(asked(engine)).toEqual(["request 1/1", "state 1", "state 1"]);
      expect(engine.run()).toMatchObject({ end: { position: "3" }, stops: [] });
      expect(engine.failures).toEqual([]);
    },
  );

  test("Engineering does not know any more what it answered: a defect, and nothing is asked for again", async () => {
    const engine = await asking();
    engine.publishing.state = async () => ({ kind: "unknown" });
    await engine.restart();
    await engine.until(() => engine.run().stops.length > 0);
    expect(engine.run().stops).toMatchObject([{ causes: [{ code: "internal-failure" }] }]);
    expect(engine.publishing.requests).toHaveLength(1);
  });
});

describe("nothing is asked for", () => {
  const reason = (engine: Conducted) => occurrenceOf(engine).delay?.reason.code;
  const no = { kind: "no", reason: { code: "ticket-withdrawn", text: "não autoriza" } } as const;
  type Hold = readonly [
    string,
    (engine: Conducted) => Promise<void>,
    (engine: Conducted) => Promise<void>,
  ];
  const authorize =
    (answer: typeof no | { kind: "yes" | "inconclusive" }) =>
    async ({ authorization }: Conducted) =>
      void authorization.units.set("u1", { run: "r1", answer });
  const holds: readonly Hold[] = [
    ["authorization-denied", authorize(no), authorize({ kind: "yes" })],
    ["authorization-inconclusive", authorize({ kind: "inconclusive" }), authorize({ kind: "yes" })],
    [
      "operating-condition",
      ({ stopInstallation }) => stopInstallation(),
      ({ startInstallation }) => startInstallation(),
    ],
    ["level", ({ suspend }) => suspend(), ({ free }) => free()],
    ["level", ({ interrupt }) => interrupt(), ({ free }) => free()],
  ];
  test.each(holds)(
    "%s: neither the first time nor one that nobody got",
    async (code, hold, lift) => {
      const both = [publishable(), publishable({ request: 1, phase: "asked" }, inAttempt)];
      await Promise.all(
        both.map(async (change) => {
          const engine = publishing(change);
          await hold(engine);
          await engine.pass(600);
          expect(engine.publishing.requests).toEqual([]);
          expect(reason(engine)).toBe(code);
          await lift(engine);
          await engine.pass(60);
          expect(engine.publishing.requests).toMatchObject([{ attempt: 1, request: 1 }]);
          expect(occurrenceOf(engine)).toMatchObject({ attempt: 1, delay: null });
          expect([...engine.accusations, ...engine.failures]).toEqual([]);
        }),
      );
    },
  );

  test("a newer answer comes while somebody says whether it may be: it comes first", async () => {
    const engine = await asking();
    await tell(engine, sampleOutcomes.held);
    engine.during.set("authorization", async () => {
      engine.during.delete("authorization");
      const answer = engine.publishing.change(activity, sampleOutcomes.uncertain);
      await engine.controller().nativeAnswers.published({ ...activity, answer });
    });
    await engine.resolveStops();
    await engine.pass(600);
    expect(engine.publishing.requests).toHaveLength(1);
    expect(occurrenceOf(engine)).toMatchObject({ delay: null, waiting: { kind: "publication" } });
  });

  test("the reserve is over: a stop, and what was already asked for is still followed", async () => {
    const reserve = { version: 1, minutes: 0, costMicroUsd: 0 };
    const none = publishing({ ...publishable(), reserve });
    await none.pass(600);
    expect(none.run().stops).toMatchObject([
      { position: null, causes: [{ code: "reserve-exhausted" }] },
    ]);
    expect(none.publishing.requests).toEqual([]);

    const engine = await asking();
    engine.set(stopFor(engine.run(), ["reserve-exhausted"], { now: start, newId: () => "p1" }));
    engine.publishing.change(activity, sampleOutcomes.done);
    await engine.restart();
    await engine.until(engine.isDone);
    expect(engine.run()).toMatchObject({ end: { position: "3" }, stops: [{ stop: "p1" }] });
  });
});

describe("an answer that comes while nothing may change", () => {
  test.each(["interrupted", "the Installation stops"])(
    "%s: it is recorded, and counts later",
    async (name) => {
      const engine = await asking();
      const [hold, lift] =
        name === "interrupted"
          ? [engine.interrupt, engine.free]
          : [engine.stopInstallation, engine.startInstallation];
      await tell(engine, sampleOutcomes.uncertain);
      await hold();
      const answer = await tell(engine, sampleOutcomes.done);
      await engine.pass(600);
      expect(answerOf(engine)).toEqual(answer);
      expect(occurrenceOf(engine)).toMatchObject({
        waiting: { kind: "publication" },
        result: null,
      });
      await lift();
      await engine.pass(1);
      expect(engine.run()).toMatchObject({ end: { position: "3" } });
    },
  );

  test("an order comes while the process is read: the answer waits", async () => {
    const engine = await asking();
    engine.during.set("definition", async () => {
      engine.during.delete("definition");
      await engine.interrupt();
    });
    await tell(engine, sampleOutcomes.done);
    await engine.pass(60);
    expect(occurrenceOf(engine)).toMatchObject({
      result: null,
      publication: { phase: "answered" },
    });
    await engine.free();
    await engine.pass(1);
    expect(occurrenceOf(engine).result).not.toBeNull();
    expect([...engine.accusations, ...engine.failures]).toEqual([]);
  });

  test("the process cannot be read: a stop, and the publication counts when it can", async () => {
    const engine = await asking();
    const read = engine.definitionContent.read.bind(engine.definitionContent);
    engine.definitionContent.read = async () => ({ kind: "unreadable" });
    await tell(engine, sampleOutcomes.done);
    expect(engine.run().stops).toMatchObject([{ causes: [{ code: "process-unreadable" }] }]);
    engine.definitionContent.read = read;
    await engine.resolveStops();
    await engine.pass(1);
    expect(engine.run()).toMatchObject({ end: { position: "3" }, stops: [] });
    expect(engine.publishing.requests).toHaveLength(1);
  });
});

test("an answer about a run that nobody knows is a defect", async () => {
  const { nativeAnswers } = publishing().controller();
  const answer = { ...sampleOutcomes.done, number: 1 };
  await expect(nativeAnswers.published({ ...activity, run: "r7", answer })).rejects.toThrow(
    "the run r7 does not exist",
  );
});

describe("Engineering breaks when it is asked", () => {
  /** `hasArrived`: it records the request, and then breaks. */
  async function breaking(hasArrived: boolean) {
    const engine = publishing();
    const request = engine.publishing.request.bind(engine.publishing);
    const state = { isBroken: true };
    engine.publishing.request = async (one) => {
      if (hasArrived) await request(one);
      if (state.isBroken) throw new Error(broken);
      return await request(one);
    };
    return { engine, state };
  }
  const stopped = [
    {
      position: "2",
      causes: [
        {
          code: "internal-failure",
          details: { kind: "operation", operation: "native-activity", times: 6 },
        },
      ],
    },
  ];

  test("six times in a row: a stop, and each time it finds out first whether the last one arrived", async () => {
    const { engine, state } = await breaking(false);
    await engine.until(() => engine.run().stops.length > 0);
    expect(engine.run().stops).toMatchObject(stopped);
    expect(asked(engine)).toEqual([
      "request 1/1",
      ...Array.from({ length: 5 }, () => ["state 1", "request 1/1"]).flat(),
    ]);
    state.isBroken = false;
    await engine.pass(600);
    expect(engine.publishing.requests).toEqual([]);
    await engine.resolveStops();
    await engine.pass(1);
    expect(engine.publishing.requests).toMatchObject([{ attempt: 1, request: 1 }]);
    expect(engine.run().stops).toEqual([]);
  });

  test("the first one arrived: the next look gets the answer", async () => {
    const { engine } = await breaking(true);
    await engine.until(() => answerOf(engine) !== null);
    expect(asked(engine)).toEqual(["request 1/1", "state 1"]);
    expect(engine.run().stops).toEqual([]);
  });

  test("it stopped, and then the answer comes by itself: nobody has to ask", async () => {
    const { engine } = await breaking(false);
    engine.publishing.state = async () => {
      throw new Error(broken);
    };
    await engine.until(() => engine.run().stops.length > 0);
    const { nativeAnswers } = engine.controller();
    const answer = { ...sampleOutcomes.done, number: 1 };
    const before = asked(engine).length;
    await nativeAnswers.published({ ...activity, attempt: 2, answer });
    await engine.pass(60);
    expect(asked(engine)).toHaveLength(before);
    await nativeAnswers.published({ ...activity, answer });
    await engine.pass(1);
    expect(engine.run()).toMatchObject({ end: { position: "3" }, stops: [] });
  });

  test("another start tries once: what it finds is another stop", async () => {
    const { engine, state } = await breaking(false);
    await engine.until(() => engine.run().stops.length > 0);
    const { stop } = engine.run().stops[0]!;
    await engine.restart();
    await engine.pass(300);
    expect(engine.run().stops).toMatchObject([{ stop, causes: [{ details: { times: 7 } }] }]);
    state.isBroken = false;
    engine.publishing.immediate = sampleOutcomes.held;
    await engine.restart();
    await engine.pass(1);
    expect(engine.run().resolvedStops).toEqual([stop]);
    expect(engine.run().stops).toMatchObject([{ causes: [{ code: "native-held" }] }]);
    expect(engine.run().stops[0]!.causes).toHaveLength(1);
  });
});

test("nobody could ask what became of it: a stop, until another start can", async () => {
  const engine = await asking();
  const state = engine.publishing.state.bind(engine.publishing);
  engine.publishing.state = async () => {
    throw new Error(broken);
  };
  await engine.restart();
  await engine.until(() => engine.run().stops.length > 0);
  engine.publishing.state = state;
  // The one that stops in the middle changes nothing.
  const stopping = new AbortController();
  engine.during.set("state 1", () => {
    engine.during.delete("state 1");
    stopping.abort();
  });
  await engine.controller().publish.plan("run/r1/2").due[0]!.run(stopping.signal);
  expect(engine.run().stops).toHaveLength(1);
  await engine.restart();
  await engine.pass(1);
  expect(engine.run()).toMatchObject({ stops: [], resolvedStops: [expect.any(String)] });
  expect(occurrenceOf(engine)).toMatchObject({ attempt: 1, publication: { request: 1 } });
});

test("each answer wakes the loop, and is something else to do, also when the one before it did not count yet", async () => {
  const engine = await asking();
  const wake = vi.fn<(object?: string) => void>();
  engine.bell.wake = wake;
  const { nativeAnswers, publish } = engine.controller();
  const marks: string[] = [];
  for (const kind of ["uncertain", "done"] as const) {
    const answer = engine.publishing.change(activity, sampleOutcomes[kind]);
    await nativeAnswers.published({ ...activity, answer });
    marks.push(publish.plan("run/r1/2").due[0]!.mark);
  }
  expect(new Set(marks).size).toBe(2);
  expect(wake).toHaveBeenCalledTimes(2);
});

test("the loop stops while Engineering answers: nobody waits for it, and another Controller finds out", async () => {
  const engine = publishing();
  const { plan } = engine.controller().publish;
  const stopping = new AbortController();
  const request = engine.publishing.request.bind(engine.publishing);
  engine.publishing.request = async (one) => {
    await request(one);
    stopping.abort();
    return await new Promise(() => undefined);
  };
  const [operation] = plan("run/r1/2").due;
  expect(plan("run/r1/2").due).toMatchObject([{ name: "ask", mark: operation!.mark }]);
  await operation!.run(stopping.signal);
  expect(occurrenceOf(engine).publication).toMatchObject({ phase: "asked", answer: null });
  await engine.restart();
  await engine.until(() => answerOf(engine) !== null);
  expect(engine.publishing.requests).toHaveLength(1);
});
