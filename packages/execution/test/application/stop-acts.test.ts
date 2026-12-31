import { describe, expect, test, vi } from "vitest";
import type { ActOn, StopActs } from "../../src/api/stop-acts.ts";
import type { Stop, StopCause, StopCode } from "../../src/api/types.ts";
import type { Run } from "../../src/domain/run.ts";
import { resolveCauses } from "../../src/domain/stops.ts";
import type { AgentScript } from "../doubles/agent-script.ts";
import { endless } from "../doubles/writes.ts";
import { invocation, occurrence, profile, sandbox } from "../invocation.ts";
import { stopFor } from "../stops.ts";
import { conducting, right } from "./conducting.ts";
import { definition, type Place, preparing, start } from "./preparing.ts";
import { says, starting } from "./starting.ts";

const on = (stop = "p1", act = "act-1"): ActOn => ({ run: "r1", stop, act });
const resolved = { kind: "done", remaining: [] };
/** What a test breaks on purpose throws this. */
const broken = "It broke on purpose.";

/** The run, stopped. `p1` is the stop. */
function stopped(codes: readonly StopCode[], change: Partial<Run> = {}): Place {
  const place = preparing({ occurrences: [occurrence()], ...change });
  place.set(stopFor(place.run(), codes, { now: start, newId: () => "p1" }));
  return place;
}

type Ask = (acts: StopActs, request: ActOn) => Promise<unknown>;
const acts: readonly (readonly [keyof StopActs, StopCode, Ask])[] = [
  ["grantAttempt", "failed", (each, request) => each.grantAttempt(request)],
  ["checkAgain", "internal-failure", (each, request) => each.checkAgain(request)],
  ["proceed", "time-exhausted", (each, request) => each.proceed(request)],
  [
    "setLimit",
    "time-exhausted",
    (each, request) => each.setLimit({ ...request, limit: "cost", value: 1 }),
  ],
  ["restartQueue", "queue-exhausted", (each, request) => each.restartQueue(request)],
];

test.each(acts)(
  "%s: one write, and who asks again after a fall gets the same answer",
  async (_name, code, ask) => {
    const whole = stopped([code]);
    const answer = await ask(whole.controller().stopActs, on());
    for (const last of [0, 1]) {
      const place = stopped([code]);
      const before = place.run();
      const writes = { ...endless(), last };
      const { stopActs } = place.controller(writes);
      // The answer of the second one was lost.
      await ask(stopActs, on()).catch(() => undefined);
      expect(writes.done).toBe(last);
      expect(place.run()).toEqual(last === 0 ? before : whole.run());
      expect(await ask(place.controller().stopActs, on())).toEqual(answer);
      expect(place.run()).toEqual(whole.run());
    }
  },
);

test("the activity is due since the act, and not since it stopped", async () => {
  const place = stopped(["failed"]);
  await place.clock.advance(60_000);
  await place.controller().stopActs.grantAttempt(on());
  expect(place.occurrence().since).toBe("2026-12-30T10:01:00.000Z");
});

test.each(acts)("%s: the loop hears that there may be more to do", async (_name, code, ask) => {
  const place = stopped([code]);
  const wake = vi.fn<(object?: string) => void>();
  place.bell.wake = wake;
  await ask(place.controller().stopActs, on());
  expect(wake).toHaveBeenCalledOnce();
});

test("while the Installation answers, somebody else resolves the stop, and another one opens: it stays", async () => {
  const place = stopped(["failed"]);
  const { stopActs } = place.controller();
  const check = place.condition.check.bind(place.condition);
  place.condition.check = async (request) => {
    place.condition.check = check;
    await stopActs.grantAttempt(on("p1", "act-2"));
    place.set(stopFor(place.run(), ["failed"], { now: start, newId: () => "p2" }));
    return await check(request);
  };
  const before = place.occurrence().limits;
  expect(await stopActs.grantAttempt(on())).toEqual({ kind: "already-resolved" });
  expect(place.run()).toMatchObject({ stops: [{ stop: "p2" }], resolvedStops: ["p1"] });
  expect(place.occurrence().limits).toEqual(before);
});

test("the work is safe while the Installation, which stops, answers: what is left waits for the next start", async () => {
  const place = stopped(["not-preserved", "internal-failure"]);
  const { stopActs } = place.controller();
  place.condition.isStopping = true;
  const { definitionContent } = place;
  const read = definitionContent.read.bind(definitionContent);
  definitionContent.read = async (request) => {
    definitionContent.read = read;
    const isSafe = ({ code }: StopCause) => code === "not-preserved";
    place.set(resolveCauses(place.run(), "p1", isSafe));
    return await read(request);
  };
  expect(await stopActs.checkAgain(on())).toEqual({ kind: "withheld" });
  place.condition.isStopping = false;
  expect(await stopActs.checkAgain(on())).toEqual(resolved);
});

test("the reserve changes: the stop says the one that holds now, and stays until somebody proceeds", async () => {
  const place = stopped(["reserve-exhausted"]);
  const { runReserve, stopActs } = place.controller();
  const limits = { minutes: 200, costMicroUsd: 30_000_000 };
  await runReserve.set({ run: "r1", version: 2, ...limits });
  expect(place.run().stops).toMatchObject([{ stop: "p1", causes: [{ limits }] }]);
  expect(await stopActs.proceed(on())).toEqual(resolved);
});

test("the work at risk is of another stop: this one waits for the next start", async () => {
  const place = stopped(["not-preserved"]);
  place.set(stopFor(place.run(), ["process-unreadable"], { now: start, newId: () => "p2" }));
  place.condition.isStopping = true;
  const { stopActs } = place.controller();
  expect(await stopActs.checkAgain(on("p2"))).toEqual({ kind: "withheld" });
});

test("checkAgain, on a run that nobody knows", async () => {
  const { stopActs } = preparing().controller();
  await expect(stopActs.checkAgain({ ...on(), run: "r7" })).rejects.toThrow("r7 does not exist");
});

test("a process that nobody could read at the start: once it can be, the first activity is due", async () => {
  const place = stopped(["process-unreadable"], { occurrences: [] });
  const { stopActs, objects, look } = place.controller();
  place.definitionContent.damage(definition.version);
  expect(await stopActs.checkAgain(on())).toEqual(resolved);
  expect(place.run()).toMatchObject({ occurrences: [], stops: [{ stop: "id-1" }] });
  expect(objects()).toEqual([]);
  place.definitionContent.repair(definition.version);
  expect(await stopActs.checkAgain(on("id-1", "act-2"))).toEqual(resolved);
  expect(place.run()).toMatchObject({ stops: [], resolvedStops: ["p1", "id-1"] });
  await look();
  expect(place.occurrence()).toMatchObject({ attempt: 1, isAttemptOpen: true });
});

test("the code could not be put in the sandbox, which was left: another one, with the Declaration read again", async () => {
  const place = preparing();
  const { stopActs, look } = place.controller();
  const prepare = place.engineering.prepare.bind(place.engineering);
  const fact = { code: "path-refused", text: "o arquivo não pode ser escrito" };
  place.engineering.prepare = async () => ({ kind: "blocked", fact });
  await look();
  const [{ stop, causes }] = place.run().stops as readonly [Stop];
  expect(causes).toMatchObject([{ code: "preparation-blocked", fact }]);
  place.set({ sandbox: null });
  place.engineering.prepare = prepare;
  await stopActs.checkAgain(on(stop));
  await look();
  expect(place.calls.filter((call) => /^(declaration|prepare)/.test(call))).toEqual([
    "declaration 1/1",
    "prepare 1 sandbox-of-id-1",
    "declaration 1/2",
    "prepare 1 sandbox-of-id-3",
  ]);
  expect(place.occurrence()).toMatchObject({ attempt: 1 });
});

describe("the queues are compared", () => {
  const other = { ...profile, model: "claude-sonnet-5-6" };
  /** The queue of the activity when it stopped was the one of now. */
  async function comparing(...codes: readonly StopCode[]) {
    const place = stopped(codes);
    const queue = { id: await idOf(place), index: 0, tried: [], withoutQuota: [] };
    place.set({ occurrences: [occurrence({ queue })] });
    return { place, ...comparer(place) };
  }
  async function idOf({ modelQueue }: Place): Promise<string> {
    const queue = await modelQueue.current({ agent: "builder" });
    return queue.kind === "offered" ? queue.id : "";
  }
  function comparer(place: Place) {
    const { compare, look } = place.controller();
    const plan = () => compare.plan(place.clock.now());
    /** Everything that is due now. */
    const run = async (signal = new AbortController().signal) => {
      for (const each of compare.objects().length > 0 ? plan().due : []) await each.run(signal);
    };
    return { compare, look, plan, run };
  }

  test.each(["queue-exhausted", "access-blocked"] as const)(
    "%s: another queue is applied, and it goes on; with the same one, whatever else changed, it does not",
    async (code) => {
      const { place, run, look } = await comparing(code);
      const before = place.run();
      await run();
      expect(place.run()).toBe(before);
      const wake = vi.fn<() => void>();
      place.bell.wake = wake;
      place.modelQueue.queues = { builder: [other], "spec-reviewer": [profile] };
      await place.clock.advance(60_000);
      await run();
      expect(place.run()).toMatchObject({ stops: [], resolvedStops: ["p1"] });
      expect(wake).toHaveBeenCalledOnce();
      await look();
      expect(place.occurrence().queue).toEqual({
        id: await idOf(place),
        index: 0,
        tried: [],
        withoutQuota: [],
      });
    },
  );

  test("the other causes stay; and when the queue is the one of before again, it still begins from the first profile", async () => {
    const { place, run, look } = await comparing("queue-exhausted", "attempts-exhausted");
    const before = place.modelQueue.queues;
    const exhausted = { ...place.occurrence().queue!, index: 1 };
    place.set({ occurrences: [occurrence({ queue: exhausted, isAttemptOpen: false })] });
    place.modelQueue.queues = { builder: [other], "spec-reviewer": [profile] };
    await run();
    expect(place.run()).toMatchObject({
      stops: [{ stop: "p1", causes: [{ code: "attempts-exhausted" }] }],
    });
    place.modelQueue.queues = before;
    await place.controller().stopActs.grantAttempt(on());
    await look();
    expect(place.occurrence().queue).toMatchObject({ id: await idOf(place), index: 0 });
  });

  test("only an agent that it calls was missing: with the same queue, it keeps its place", async () => {
    const place = preparing();
    const id = await idOf(place);
    const queue = { id, index: 1, tried: [], withoutQuota: [] };
    place.set({ occurrences: [occurrence({ queue })] });
    const { queues } = place.modelQueue;
    place.modelQueue.queues = { builder: queues!["builder"]! };
    await place.controller().look();
    expect(place.run().stops).toHaveLength(1);
    place.modelQueue.queues = queues;
    await comparer(place).run();
    expect(place.run().stops).toEqual([]);
    expect(place.occurrence().queue).toEqual(queue);
  });

  test("the team resolves it while the queue is read: the place where the activity goes on stays", async () => {
    const { place, run } = await comparing("queue-exhausted");
    place.modelQueue.queues = { builder: [other], "spec-reviewer": [profile] };
    const current = place.modelQueue.current.bind(place.modelQueue);
    const queue = { id: "new", index: 1, tried: [], withoutQuota: [] };
    place.modelQueue.current = async (request) => {
      place.modelQueue.current = current;
      await place.controller().stopActs.restartQueue(on());
      place.set({ occurrences: [occurrence({ queue })] });
      return await current(request);
    };
    await run();
    expect(place.occurrence().queue).toEqual(queue);
  });

  test("nothing is applied, or the bound version cannot be read: nobody knows, and it waits", async () => {
    for (const arrange of [
      ({ modelQueue }: Place) => void (modelQueue.queues = null),
      ({ definitionContent }: Place) => definitionContent.damage(definition.version),
    ]) {
      const { place, run } = await comparing("queue-exhausted");
      place.modelQueue.queues = { builder: [other], "spec-reviewer": [other] };
      arrange(place);
      const before = place.run();
      await run();
      expect(place.run()).toBe(before);
    }
  });

  test.each(["builder", "spec-reviewer"])(
    "the agent %s was not in the applied Definition: it goes on when it is, and not when another one is",
    async (missing) => {
      const place = preparing();
      const queues = { builder: [other], "spec-reviewer": [other] };
      place.modelQueue.queues = Object.fromEntries(
        Object.entries(queues).filter(([name]) => name !== missing),
      );
      await place.controller().look();
      expect(place.run().stops).toMatchObject([{ causes: [{ fact: { code: "agent-missing" } }] }]);
      const { run } = comparer(place);
      const before = place.run();
      await run();
      expect(place.run()).toBe(before);
      place.modelQueue.queues = queues;
      await place.clock.advance(60_000);
      await run();
      expect(place.run().stops).toEqual([]);
    },
  );

  test("two agents were missing, and one is there: another stop says which one still is not", async () => {
    const place = preparing();
    place.modelQueue.queues = {};
    const { look } = place.controller();
    await look();
    const { run } = comparer(place);
    place.modelQueue.queues = { builder: [other] };
    await run();
    await look();
    expect(place.run()).toMatchObject({
      stops: [
        { causes: [{ fact: { text: "A Definição aplicada não tem o agente spec-reviewer." } }] },
      ],
      resolvedStops: ["id-1"],
    });
  });

  test("a damaged record holds only its own run", async () => {
    const { place, run } = await comparing("queue-exhausted");
    place.kept.runs.set("r2", place.run());
    place.kept.damaged.add("r2");
    place.modelQueue.queues = { builder: [other], "spec-reviewer": [profile] };
    await run();
    expect(place.run().stops).toEqual([]);
  });

  test("only of who stopped for that, every 60 s, and at once in each start", async () => {
    expect(comparer(stopped(["failed"])).compare.objects()).toEqual([]);
    const { place, compare, plan, run } = await comparing("queue-exhausted");
    expect(compare.objects()).toEqual(["queues"]);
    const [first] = plan().due;
    expect(first).toMatchObject({ name: "compare" });
    expect(plan().due[0]!.mark).toBe(first!.mark);
    await run();
    await place.clock.advance(20_000);
    expect(plan()).toEqual({ due: [], next: place.clock.now().add({ seconds: 40 }) });
    expect(comparer(place).plan().due).toHaveLength(1);
    await place.clock.advance(40_000);
    expect(plan().due[0]!.mark).not.toBe(first!.mark);
  });

  test("what cannot be compared is still due, and the loop that stops waits for nobody", async () => {
    const { place, plan, run } = await comparing("queue-exhausted");
    const current = place.modelQueue.current.bind(place.modelQueue);
    place.modelQueue.current = async () => {
      throw new Error(broken);
    };
    await expect(run()).rejects.toThrow(broken);
    expect(plan().due).toHaveLength(1);
    const stopping = new AbortController();
    place.modelQueue.current = async (request) => {
      stopping.abort();
      await new Promise(() => undefined);
      return await current(request);
    };
    await run(stopping.signal);
    expect(plan().due).toHaveLength(1);
  });

  test("the team resolves it in the meantime, and it stops again: the other stop stays", async () => {
    const { place, run } = await comparing("queue-exhausted");
    place.modelQueue.queues = { builder: [other], "spec-reviewer": [profile] };
    const current = place.modelQueue.current.bind(place.modelQueue);
    place.modelQueue.current = async (request) => {
      place.modelQueue.current = current;
      await place.controller().stopActs.restartQueue(on());
      place.set(stopFor(place.run(), ["queue-exhausted"], { now: start, newId: () => "p2" }));
      return await current(request);
    };
    await run();
    expect(place.run()).toMatchObject({ stops: [{ stop: "p2" }], resolvedStops: ["p1"] });
  });
});

describe("the loop gives up an operation", () => {
  const failure = { object: "run/r1/0", operation: "work", times: 6 };
  test("its agent has to end before anybody hears of it, and nothing else does", async () => {
    const place = await starting();
    await place.look();
    const wake = vi.fn<() => void>();
    place.bell.wake = wake;
    await place.giveUp({ ...failure, operation: "accept" });
    expect(place.supervisors.get(place.last().id)!.isHalted()).toBe(true);
    expect(place.run()).toMatchObject({
      invocations: [{ end: { cause: "internal-failure" } }],
      stops: [{ position: "0", causes: [{ details: { operation: "accept-result", times: 6 } }] }],
    });
    expect(wake).toHaveBeenCalledOnce();
  });
  test.each([
    ["an operation that the loop never gives up", { ...failure, operation: "cease" }],
    ["an activity that nobody knows", { ...failure, object: "run/r7/0" }],
  ])("%s: nothing stops", async (_name, given) => {
    const place = preparing({ sandbox: sandbox(), invocations: [invocation()] });
    const before = place.run();
    await place.controller().giveUp(given);
    expect(place.run()).toBe(before);
  });
});

describe("a stop by a defect, at the next start", () => {
  const script: AgentScript = () => [says, { deliver: right }];
  /** What says whether the work may begin, or what judges the result, is broken until the test says so. */
  async function breaking(what: "work" | "accept") {
    const engine = conducting(script, { sandbox: sandbox() });
    await engine.startUnit();
    const state = { isBroken: true, asked: 0 };
    const breaks = () => {
      state.asked += 1;
      if (state.isBroken) throw new Error(broken);
    };
    engine.during.set(what === "work" ? "authorization" : "definition", () => {
      if (what === "work" || engine.occurrence().delivery) breaks();
    });
    await engine.until(() => engine.run().stops.length > 0 && engine.isOver());
    return { engine, state };
  }
  const saying = (times: number) => [
    { causes: [{ code: "internal-failure", details: { kind: "operation", times } }] },
  ];

  test.each(["work", "accept"] as const)(
    "%s is tried once: it fails, and the stop is the same; it ends, and the stop is over",
    async (what) => {
      const { engine, state } = await breaking(what);
      expect(engine.run().stops).toMatchObject(saying(6));
      const [{ stop }] = engine.run().stops as readonly [Stop];
      await engine.pass(300);
      expect(state.asked).toBe(6);

      await engine.restart();
      await engine.pass(300);
      expect(state.asked).toBe(7);
      expect(engine.run().stops).toMatchObject(saying(7));
      expect(engine.run().stops[0]!.stop).toBe(stop);

      state.isBroken = false;
      await engine.restart();
      await engine.until(() => engine.occurrence().result !== null);
      expect(engine.run()).toMatchObject({ stops: [], resolvedStops: [stop], invocations: [{}] });
      expect(engine.accusations).toEqual([]);
    },
  );

  test("it waits for something else: it is tried once more when it may be", async () => {
    const { engine, state } = await breaking("work");
    await engine.interrupt();
    await engine.restart();
    await engine.pass(300);
    expect(engine.run().stops).toHaveLength(1);
    state.isBroken = false;
    await engine.free();
    await engine.until(() => engine.occurrence().result !== null);
    expect(engine.run()).toMatchObject({ stops: [] });
  });

  test("what stops the activity then is something else: another stop", async () => {
    const { engine, state } = await breaking("work");
    const [{ stop }] = engine.run().stops as readonly [Stop];
    state.isBroken = false;
    engine.modelQueue.queues = {};
    await engine.restart();
    await engine.until(() => engine.run().resolvedStops.length > 0);
    expect(engine.run().resolvedStops).toEqual([stop]);
    expect(engine.run().stops).toMatchObject([{ causes: [{ code: "queue-exhausted" }] }]);
    expect(engine.run().stops[0]!.causes).toHaveLength(1);
  });

  test("the Controller stops in the middle of it: the stop stays", async () => {
    const place = stopped(["process-unreadable"]);
    place.set({ stops: [] });
    const { giveUp, plan } = place.controller();
    await giveUp({ object: "run/r1/0", operation: "work", times: 6 });
    const before = place.run();
    const stopping = new AbortController();
    place.during.set("authorization", () => stopping.abort());
    await plan("run/r1/0").due[0]!.run(stopping.signal);
    expect(place.run()).toBe(before);
  });
});
