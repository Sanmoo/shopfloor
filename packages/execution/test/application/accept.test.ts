import { describe, expect, test, vi } from "vitest";
import type { ChangeAroundActivity } from "../../src/api/change-around-activity.ts";
import type { TurnMessage } from "../../src/application/agent-port.ts";
import type { AgentStep } from "../../src/domain/process.ts";
import type { Occurrence } from "../../src/domain/run.ts";
import type { Move } from "../doubles/agent-script.ts";
import { occurrence, sandbox } from "../invocation.ts";
import { flush } from "./ceasing.ts";
import { conducting, type Conducted, right } from "./conducting.ts";
import { definition } from "./preparing.ts";
import { bash, says, starting } from "./starting.ts";

const deliver: Move = { deliver: right };
const wrong: Move = { deliver: { alerts: [] } };
const framed = (problems: string) =>
  `The Factory did not accept this result. Fix every item below and deliver the whole result again.\n\n${problems}`;
const missing = framed("justification: required");
const again = "Your last result does not count. Deliver it again.";
const nothingCame = framed("No result was delivered: call deliverResult.");

/** The first attempt has its sandbox. `turns`: what the agent does in each one. `heard`: what it was told in each. */
async function delivering(
  turns: readonly (readonly Move[] | ((engine: Conducted) => readonly Move[]))[],
  change: Partial<Occurrence> = {},
) {
  const heard: TurnMessage[] = [];
  const inspected: Parameters<ChangeAroundActivity["inspect"]>[0][] = [];
  const engine: Conducted = conducting(
    ({ message, number }) => {
      heard.push(message);
      const turn = turns[number - 1]!;
      return typeof turn === "function" ? turn(engine) : turn;
    },
    {
      sandbox: sandbox(),
      occurrences: [occurrence({ attempt: 1, queue: null, ...change })],
    },
  );
  const accuse = engine.witness.inspects.bind(engine.witness);
  engine.witness.inspects = (request, answer) => {
    inspected.push(request);
    accuse(request, answer);
  };
  await engine.startUnit();
  const { run, until, isOver, occurrence: now } = engine;
  return {
    ...engine,
    heard,
    inspected,
    /** Before the answer about the first delivery. */
    whileJudged: (act: () => Promise<unknown>) =>
      void engine.during.set("inspect 1", async () => {
        engine.during.clear();
        await act();
      }),
    toResult: () => until(() => now().result !== null),
    toStop: () => until(() => run().stops.length > 0 && isOver()),
    /** What may never happen, and what the loop would do again. */
    wrongs: () => [...engine.accusations, ...engine.failures],
    last: () => run().invocations.at(-1)!,
  };
}

const leaveFile =
  (text = "of the agent") =>
  ({ engineering }: Conducted): Move => ({
    act: async () => void engineering.sandboxes.get("sb1")!.set("/workspace/checkout/a.ts", text),
  });

test("what comes back goes to the same agent, all of it at once, and its time and its cost go on", async () => {
  const busy = ({ clock }: Conducted): Move => ({ act: () => clock.sleep(30_000) });
  const {
    toResult,
    heard,
    last,
    occurrence: now,
    wrongs,
  } = await delivering([(engine) => [busy(engine), wrong], (engine) => [busy(engine)], [deliver]]);
  await toResult();
  expect(heard.slice(1)).toEqual([
    { kind: "correct", text: missing },
    { kind: "correct", text: nothingCame },
  ]);
  expect(last()).toMatchObject({ end: { cause: "delivered" }, turns: [{}, {}, {}] });
  expect(now()).toMatchObject({ attempt: 1, resends: 2, result: { output: right } });
  expect(now().spent).toMatchObject({ costMicroUsd: 20_000 });
  expect(now().spent.seconds).toBeGreaterThanOrEqual(60);
  expect(wrongs()).toEqual([]);
});

test("what Engineering finds takes none of the times that the form has", async () => {
  const place = await delivering([
    (engine) => [leaveFile("1")(engine), wrong],
    [wrong],
    (engine) => [leaveFile("2")(engine), wrong],
    ({ engineering }) => [
      { act: async () => void engineering.commitIn("sb1", { "a.ts": "2" }) },
      wrong,
    ],
    (engine) => [leaveFile("3")(engine), deliver],
    ({ engineering }) => [
      { act: async () => void engineering.commitIn("sb1", { "a.ts": "3" }) },
      deliver,
    ],
  ]);
  await place.toResult();
  const dirty = framed(
    "These files have changes that are not committed: a.ts. Commit or undo them.",
  );
  expect(place.heard.slice(1).map((message) => "text" in message && message.text)).toEqual([
    dirty,
    dirty,
    dirty,
    framed("title: required\nbody: required"),
    dirty,
  ]);
  expect(place.occurrence()).toMatchObject({ resends: 1, result: { version: "c3" } });
  expect(place.inspected).toEqual(
    [1, 2, 3, 4, 5, 6].map((delivery) => ({
      unit: "u1",
      run: "r1",
      position: "0",
      attempt: 1,
      sandbox: "sb1",
      mayModify: true,
      delivery,
    })),
  );
  expect(place.wrongs()).toEqual([]);
});

test("an agent that never delivers: nobody inspects what it left, and the third time is the last", async () => {
  const { toStop, inspected, run, wrongs, resolveStops, until, heard, last } = await delivering([
    [],
    [],
    [],
    [deliver],
  ]);
  await toStop();
  expect(inspected).toEqual([]);
  expect(run()).toMatchObject({
    invocations: [{ end: { cause: "output-rejected" }, turns: [{}, {}, {}] }],
    occurrences: [{ isAttemptOpen: false, resends: 2 }],
    stops: [{ causes: [{ code: "output-invalid", fact: { code: "nothing-delivered" } }] }],
  });
  // The next attempt knows why, and has its own times.
  await resolveStops();
  await until(() => heard.length === 4 && last().turns.length === 1);
  expect(heard[3]).toMatchObject({ kind: "begin", context: { returned: nothingCame } });
  expect(run().occurrences[0]).toMatchObject({ attempt: 2, resends: 0 });
  expect(wrongs()).toEqual([]);
});

test("the code was refused: the next agent starts from what was good, and hears why its work is not there", async () => {
  const place = await delivering([
    ({ engineering }) => [
      { act: async () => void engineering.commitIn("sb1", { "a.ts": "of the agent" }, true) },
      deliver,
    ],
    [deliver],
  ]);
  await place.toStop();
  await place.resolveStops();
  await place.toResult();
  expect(place.heard[1]).toMatchObject({
    context: { code: [{ commit: "c1" }], recovery: [{ code: "commits-refused" }] },
  });
});

test("a read-only activity: Engineering knows it, and refuses what changed", async () => {
  const { standard } = definition.processes;
  const [build, ...rest] = standard!.entries.implement;
  const reading = { ...(build as AgentStep), modifiesChange: false };
  const place = await delivering([(engine) => [leaveFile()(engine), deliver]]);
  const version = `acme/factory-definition@${"3".repeat(40)}` as const;
  place.set({ request: { ...place.run().request, definition: version } });
  place.definitionContent.keep({
    ...definition,
    version,
    processes: { standard: { ...standard!, entries: { implement: [reading, ...rest] } } },
  });
  await place.toStop();
  expect(place.inspected).toMatchObject([{ mayModify: false }]);
  expect(place.run()).toMatchObject({
    sandbox: { hasRefused: true },
    stops: [
      {
        causes: [
          {
            code: "failed",
            fact: {
              code: "content-changed",
              text: "o código mudou numa atividade que só podia ler",
            },
          },
        ],
      },
    ],
  });
});

describe("while Engineering answers", () => {
  test.each<[string, (place: Conducted) => Promise<unknown>]>([
    ["the team interrupts", ({ interrupt }) => interrupt()],
    ["the Installation stops", ({ stopInstallation }) => stopInstallation()],
  ])("%s: the answer does not count, and the same delivery is judged again", async (_name, act) => {
    const place = await delivering([[deliver]]);
    place.whileJudged(() => act(place));
    await place.until(() => place.run().invocations[0]?.commands === "stopped");
    await place.pass(300);
    expect(place.occurrence()).toMatchObject({
      result: null,
      isAttemptOpen: true,
      delivery: { number: 1, judgement: null },
    });
    await place.free();
    await place.startInstallation();
    await place.toResult();
    expect(place.inspected.map(({ delivery }) => delivery)).toEqual([1, 1]);
    expect(place.run().invocations).toHaveLength(1);
    expect(place.wrongs()).toEqual([]);
  });

  test("the team interrupts, and lets it go on right after the answer did not count: it is asked again, and nothing failed", async () => {
    const place = await delivering([[deliver]]);
    const answer = Promise.withResolvers<void>();
    let isAsked = false;
    place.whileJudged(async () => {
      isAsked = true;
      await answer.promise;
    });
    await place.until(() => isAsked);
    await place.interrupt();
    await place.until(() => place.run().invocations[0]!.commands === "stopped");
    const { kept, orders } = place;
    const keep = kept.runs.set.bind(kept.runs);
    // Before the loop looks at what became of the question.
    kept.runs.set = (id, run) => {
      kept.runs.set = keep;
      orders.delete("interrupted");
      return keep(id, { ...run, level: { version: 2, level: "free" } });
    };
    answer.resolve();
    await place.toResult();
    expect(place.inspected).toHaveLength(2);
    expect(place.wrongs()).toEqual([]);
  });

  test("the team suspends it: the result is accepted, and also a correction goes on", async () => {
    const place = await delivering([[wrong], [deliver]]);
    place.whileJudged(place.suspend);
    await place.toResult();
    expect(place.run()).toMatchObject({
      level: { level: "suspended" },
      invocations: [{ end: { cause: "delivered" }, turns: [{}, {}] }],
      end: { position: "1/c0/0" },
    });
    expect(place.wrongs()).toEqual([]);
  });

  test("the sandbox is gone: the attempt is another one, and the answer is of nobody", async () => {
    const place = await delivering([[deliver], [deliver]]);
    place.whileJudged(place.loseSandbox);
    await place.until(() => place.isOver() && place.run().invocations.length > 0);
    expect(place.occurrence()).toMatchObject({
      isAttemptOpen: false,
      delivery: { judgement: { kind: "discarded" } },
    });
    await place.toResult();
    expect(place.occurrence()).toMatchObject({ attempt: 2 });
    expect(place.wrongs()).toEqual([]);
  });

  test("the output gets another number: only the answer about that one counts", async () => {
    const place = await delivering([[deliver]]);
    place.whileJudged(async () => {
      const { delivery } = place.occurrence();
      place.set({
        occurrences: [{ ...place.occurrence(), delivery: { ...delivery!, number: 7 } }],
      });
    });
    await place.toResult();
    expect(place.inspected.map(({ delivery }) => delivery)).toEqual([1, 7]);
  });

  test("the loop stops: nobody waits for the answer, and nothing is recorded", async () => {
    const place = await starting({}, [deliver]);
    await place.look();
    const stopping = new AbortController();
    const reached = Promise.withResolvers<void>();
    const { accept } = place;
    const [object] = accept.objects();
    const [operation] = accept.plan(object!).due;
    // The same thing is due, however many times one looks.
    expect(accept.plan(object!).due[0]!.mark).toBe(operation!.mark);
    expect(operation!.mark).toBe("2/1/judge");
    place.during.set("inspect 1", async () => {
      reached.resolve();
      await new Promise(() => undefined);
    });
    const working = operation!.run(stopping.signal);
    await reached.promise;
    const before = place.run();
    stopping.abort();
    expect(await working).toBeUndefined();
    expect(place.run()).toBe(before);
  });
});

describe("the end of the agent could not be recorded: it comes before what its delivery waits for", () => {
  const object = "run/r1/0";
  test("the judgement", async () => {
    const place = await starting({}, [deliver]);
    await place.look();
    expect(place.accept.objects()).toEqual([object]);
    place.supervisors.get(place.last().id)!.halt();
    expect(place.accept.objects()).toEqual([]);
    await place.cease();
    expect(place.last()).toMatchObject({ end: { cause: "internal-failure" }, commands: "stopped" });
    expect(place.accept.objects()).toEqual([object]);
  });
  test("the correction, which the next agent hears", async () => {
    const place = await starting({}, [wrong]);
    await place.look();
    await place.accept.plan(object).due[0]!.run(new AbortController().signal);
    expect(place.objects()).toEqual([object]);
    place.supervisors.get(place.last().id)!.halt();
    expect(place.objects()).toEqual([]);
    await place.cease();
    expect(place.objects()).toEqual([object]);
    await place.look();
    expect(place.context()).toMatchObject({ returned: missing });
  });
});

test("the agent stops as soon as it is judged, and the loop hears that there is more to do", async () => {
  const place = await starting({}, [deliver]);
  await place.look();
  const wake = vi.fn<(object?: string) => void>();
  place.bell.wake = wake;
  const [object] = place.accept.objects();
  await place.accept.plan(object!).due[0]!.run(new AbortController().signal);
  await flush();
  expect([...place.machine.processes.values()]).toMatchObject([{ isAlive: false }]);
  expect(place.last()).toMatchObject({ end: { cause: "delivered" }, goneAt: null });
  expect(wake).toHaveBeenCalledOnce();
});

test.each<{ name: string; asked: string; judgement: string | undefined; cause: string }>([
  { name: "judged", asked: "inspect 1", judgement: undefined, cause: "internal-failure" },
  // Its agent is over already.
  { name: "judged after an order", asked: "inspect 1", judgement: undefined, cause: "level" },
  { name: "accepted", asked: "definition", judgement: "approved", cause: "delivered" },
])(
  "what is delivered cannot be $name, again and again: it stops, no other agent takes its place, and the same one goes on when the team asks",
  async ({ asked, judgement, cause }) => {
    const place = await delivering([[deliver]]);
    let isBroken = true;
    const breaks = () => {
      const { delivery } = place.occurrence();
      if (isBroken && delivery && delivery.judgement?.kind === judgement)
        throw new Error("It broke.");
    };
    place.during.set(asked, async () => {
      if (cause === "level") await place.interrupt();
      place.during.set(asked, breaks);
      breaks();
    });
    await place.until(() => place.failures.length > 0 || place.orders.size > 0);
    await place.until(() => cause !== "level" || place.isOver());
    await place.free();
    await place.until(() => place.run().stops.length > 0 && place.isOver());
    const details = { kind: "operation", operation: "accept-result", times: 6 };
    const stopped = {
      invocations: [{ end: { cause } }],
      occurrences: [{ attempt: 1, isAttemptOpen: true, result: null, delivery: { number: 1 } }],
      stops: [{ causes: [{ code: "internal-failure", details }] }],
    };
    expect(place.run()).toMatchObject(stopped);
    await place.pass(300);
    expect(place.run()).toMatchObject(stopped);
    expect(place.failures).toHaveLength(6);
    isBroken = false;
    await place.resolveStops();
    await place.toResult();
    expect(place.run()).toMatchObject({ invocations: [{}], stops: [] });
    expect(place.accusations).toEqual([]);
  },
);

test("what could not be judged comes back, once it can: nothing stops the activity, and the next agent hears it", async () => {
  const place = await delivering([[wrong], [deliver]]);
  place.during.set("inspect 1", () => {
    throw new Error("It broke.");
  });
  await place.until(() => place.run().stops.length > 0 && place.isOver());
  place.during.clear();
  // Nobody asks: the next start tries once.
  await place.restart();
  await place.toResult();
  expect(place.heard[1]).toMatchObject({ kind: "begin", context: { returned: missing } });
  expect(place.run()).toMatchObject({ stops: [], resolvedStops: [expect.any(String)] });
  expect(place.accusations).toEqual([]);
});

test("the Controller falls after the approval: the result is accepted, and nobody inspects it again", async () => {
  const place = await delivering([[deliver]]);
  await place.until(() => place.last()?.end?.cause === "delivered");
  await place.restart();
  await place.toResult();
  expect(place.inspected).toHaveLength(1);
  expect(place.run().invocations).toHaveLength(1);
  expect(place.wrongs()).toEqual([]);
});

test("the Controller falls with a delivery to judge: it is judged without its agent, and another one hears why it came back", async () => {
  const place = await delivering([[wrong], [deliver]]);
  place.whileJudged(async () => place.fallAfter(place.writes()));
  await place.toResult();
  expect(place.run().invocations).toMatchObject([
    { end: { cause: "controller-gone" }, turns: [{}] },
    { end: { cause: "delivered" } },
  ]);
  expect(place.inspected.map(({ delivery }) => delivery)).toEqual([1, 1, 2]);
  expect(place.heard[1]).toMatchObject({ kind: "begin", context: { returned: missing } });
  expect(place.occurrence()).toMatchObject({ attempt: 1 });
  expect(place.wrongs()).toEqual([]);
});

test("the sandbox was gone before: only the delivery is lost, and the same attempt goes on in another one", async () => {
  const place = await delivering([[deliver], [deliver]]);
  place.whileJudged(async () => {
    place.engineering.gone.add("sb1");
    place.situation.situations.set("sb1", { kind: "ceased" });
  });
  await place.until(() => place.run().sandbox?.isLost === true && place.isOver());
  expect(place.run()).toMatchObject({
    invocations: [{ end: { cause: "sandbox-lost" } }],
    occurrences: [{ attempt: 1, isAttemptOpen: true, result: null }],
    stops: [],
  });
  await place.toResult();
  expect(place.occurrence()).toMatchObject({ attempt: 1 });
  expect(place.heard[1]).toMatchObject({ context: { returned: again } });
});

test.each<{ name: string; first: Move[]; isKept: boolean; returned: string | null }>([
  { name: "it is told so", first: [deliver], isKept: true, returned: again },
  { name: "without its conversation", first: [deliver], isKept: false, returned: null },
  { name: "there was no result", first: [], isKept: true, returned: null },
])("the agents after a delivery that was lost: $name", async ({ first, isKept, returned }) => {
  const place = await delivering([
    ({ during, interrupt }) => [
      says,
      // As its judgement begins.
      { act: async () => void during.set("definition", interrupt) },
      ...first,
    ],
    [bash],
    [deliver],
  ]);
  await place.until(() => place.run().invocations.length > 0 && place.isOver());
  place.during.clear();
  await place.loseSandbox();
  if (!isKept) place.files.texts.clear();
  await place.free();
  await place.until(() => place.commands.size > 0);
  await place.interrupt();
  await place.until(place.isOver);
  await place.free();
  await place.toResult();
  expect(place.heard[1]).toMatchObject({
    context: { kind: isKept ? "resumed" : "first", returned },
  });
  expect(place.run().invocations).toHaveLength(3);
  expect(place.wrongs()).toEqual([]);
});

test("the work could not be brought: the agent ends, and nobody else goes there", async () => {
  const place = await delivering([[deliver]]);
  place.engineering.silent.add("sb1");
  await place.toStop();
  const { delivery } = place.occurrence();
  expect(place.run()).toMatchObject({
    invocations: [{ end: { cause: "not-preserved" } }],
    occurrences: [{ isAttemptOpen: true }],
    stops: [
      {
        causes: [
          {
            code: "not-preserved",
            fact: { text: "o ambiente não responde" },
            details: { kind: "risk", risk: { dataMissing: true } },
          },
        ],
      },
    ],
  });
  await place.pass(300);
  expect(place.occurrence().delivery).toEqual(delivery);
  expect(place.inspected).toHaveLength(1);
  expect(place.run().invocations).toHaveLength(1);
  // The team asks before it fixed anything, and then after.
  const [stop] = place.run().stops;
  await place.resolveStops();
  await place.until(() => place.occurrence().delivery?.judgement !== null);
  expect(place.run().stops).toEqual([stop]);
  await place.answerAgain();
  await place.toResult();
  expect(place.run()).toMatchObject({ invocations: [{}], stops: [], resolvedStops: [stop!.stop] });
  expect(place.wrongs()).toEqual([]);
});

describe("the work could not be brought, and the team asks again while nothing may be accepted", () => {
  const orders = {
    "the Installation stops": [
      (place: Conducted) => place.stopInstallation(),
      (place: Conducted) => place.startInstallation(),
    ],
    "the team interrupted it": [
      (place: Conducted) => place.interrupt(),
      (place: Conducted) => place.free(),
    ],
  } as const;
  const names = Object.keys(orders) as (keyof typeof orders)[];
  async function stopped(moves: Parameters<typeof delivering>[0], name: keyof typeof orders) {
    const place = await delivering(moves);
    place.engineering.silent.add("sb1");
    await place.toStop();
    await orders[name][0](place);
    return place;
  }

  test.each(names)("%s: it is judged, and accepted only after", async (name) => {
    const place = await stopped([[deliver]], name);
    await place.answerAgain();
    await place.until(() => place.run().stops.length === 0);
    await place.pass(300);
    expect(place.occurrence()).toMatchObject({
      result: null,
      delivery: { judgement: { kind: "approved" } },
    });
    await orders[name][1](place);
    await place.toResult();
    expect(place.run().invocations).toHaveLength(1);
    expect(place.wrongs()).toEqual([]);
  });

  test.each(names)("%s: it has to be corrected, and an agent hears it only after", async (name) => {
    const place = await stopped([(engine) => [leaveFile()(engine), deliver], [deliver]], name);
    await place.answerAgain();
    await place.until(() => place.run().stops.length === 0);
    await place.pass(300);
    expect(place.heard).toHaveLength(1);
    await orders[name][1](place);
    await place.until(() => place.heard.length > 1);
    expect(place.heard[1]).toMatchObject({
      context: { returned: expect.stringContaining("a.ts") as string },
    });
    expect(place.occurrence()).toMatchObject({ attempt: 1 });
    expect(place.accusations).toEqual([]);
  });

  test("the requester ended it: nobody looks at it any more", async () => {
    const place = await delivering([[deliver]]);
    place.engineering.silent.add("sb1");
    await place.toStop();
    await place.end();
    await place.answerAgain();
    await place.pass(300);
    expect(place.inspected).toHaveLength(1);
  });
});

describe("the last cent goes with the message that delivers", () => {
  const limits = { attempts: 3, minutes: 90, costMicroUsd: 10_000 };
  test("it is right: accepted", async () => {
    const place = await delivering([[deliver]], { limits });
    await place.toResult();
    expect(place.run()).toMatchObject({ end: { position: "1/c0/0" }, stops: [] });
  });
  test("it is wrong: the agent hears nothing more, and the next one hears it first of all", async () => {
    const place = await delivering([[wrong], [deliver]], { limits });
    await place.toStop();
    expect(place.run()).toMatchObject({
      invocations: [{ end: { cause: "occurrence-cost" }, turns: [{}] }],
      occurrences: [{ attempt: 1, isAttemptOpen: true }],
      stops: [{ causes: [{ code: "cost-exhausted" }] }],
    });
    await place.resolveStops();
    expect(place.occurrence().limits).toEqual({ ...limits, costMicroUsd: 20_000_000 });
    await place.toResult();
    expect(place.heard[1]).toMatchObject({ kind: "begin", context: { returned: missing } });
    expect(place.occurrence()).toMatchObject({ attempt: 1 });
    expect(place.wrongs()).toEqual([]);
  });
});

test("the Installation may finish nothing, and no agent has to end: a correction waits for it", async () => {
  const place = await delivering([[wrong], [deliver]]);
  place.whileJudged(async () => undefined);
  await place.until(() => place.occurrence().delivery?.judgement?.kind === "returned");
  place.kept.restriction = { start: true, finish: true };
  await place.pass(300);
  expect(place.heard).toHaveLength(1);
  expect(place.last().end).toBeNull();
  place.kept.restriction = { start: false, finish: false };
  await place.toResult();
  expect(place.wrongs()).toEqual([]);
});

test.each(["judged", "accepted"])(
  "the bound version cannot be read when it is %s: one stop, and it waits",
  async (when) => {
    const place = await delivering([
      ({ definitionContent }) => [
        {
          act: async () => {
            if (when === "judged") definitionContent.damage(definition.version);
          },
        },
        deliver,
      ],
    ]);
    if (when === "accepted")
      place.whileJudged(async () => place.definitionContent.damage(definition.version));
    await place.until(() => place.run().stops.length > 0);
    const before = place.occurrence();
    await place.pass(300);
    // Who judges it still has to look at the sandbox.
    const preservations = when === "judged" ? 0 : 1;
    expect(place.run()).toMatchObject({
      occurrences: [{ ...before, isAttemptOpen: true, result: null, preservations }],
      stops: [{ position: null, causes: [{ code: "process-unreadable" }] }],
    });
    place.definitionContent.repair(definition.version);
    await place.resolveStops();
    await place.toResult();
    expect(place.inspected).toHaveLength(1);
    expect(place.wrongs()).toEqual([]);
  },
);

describe("the disk is full when the end of the agent has to be recorded", () => {
  /** The next writes of the run fail, that many. */
  const fail = ({ kept }: Conducted, times: number) => {
    const keep = kept.runs.set.bind(kept.runs);
    let left = times;
    kept.runs.set = (id, run) => {
      if (left-- > 0) throw new Error("ENOSPC");
      return keep(id, run);
    };
  };
  test.each<[string, number, (place: Conducted) => boolean]>([
    [
      "as the correction begins",
      2,
      (place) => place.occurrence().delivery?.judgement?.kind === "returned",
    ],
    ["as the judgement is recorded", 2, (place) => place.occurrence().delivery !== null],
    ["as the agent is asked to end", 5, (place) => place.occurrence().delivery !== null],
  ])("%s: nobody forgets it, and the result is accepted in the end", async (_name, times, isSo) => {
    const place = await delivering([[wrong], [deliver], [deliver]]);
    await place.until(() => isSo(place));
    fail(place, times);
    await place.toResult();
    expect(place.accusations).toEqual([]);
    expect(place.isOver()).toBe(true);
    expect(place.failures).not.toEqual([]);
  });
  test("as the corrected result is recorded", async () => {
    const place: Conducted & { toResult(): Promise<void> } = await delivering([
      [wrong],
      (engine) => [{ act: async () => fail(engine, 3) }, deliver],
      [deliver],
    ]);
    await place.toResult();
    expect(place.accusations).toEqual([]);
    expect(place.run().invocations).toMatchObject([
      { end: { cause: "internal-failure" } },
      { end: { cause: "delivered" } },
    ]);
  });
});
