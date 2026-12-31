import { describe, expect, test, vi } from "vitest";
import type { AgentOrder, CountedMessage } from "../../src/application/agent-port.ts";
import type { Profile } from "../../src/domain/process.ts";
import type { Occurrence } from "../../src/domain/run.ts";
import type { Move } from "../doubles/agent-script.ts";
import { occurrence, profile } from "../invocation.ts";
import { factory, flush, ofFirst, orderOf, secret, start } from "./ceasing.ts";

const hangs: Move = { hang: true };
const bash: Move = { calls: [{ tool: "bash", input: { command: "npm test" } }] };
const minutes = (count: number) => count * 60_000;
const nothing = { seconds: 0, costMicroUsd: 0, unknownMessages: 0 };
const forAWhile = (): AbortSignal => new AbortController().signal;

/** An agent in its first turn. `before`: what the activity spent until now. */
async function working(
  script: readonly Move[],
  before: Partial<Occurrence> = {},
  order: Partial<AgentOrder> = {},
) {
  const place = factory(script);
  const offered = await place.modelQueue.current({ agent: "builder" });
  const queue = { id: "id" in offered ? offered.id : "", index: 0, tried: [], withoutQuota: [] };
  place.kept.runs.set("r1", { ...place.run(), occurrences: [occurrence({ queue, ...before })] });
  const controller = place.controller();
  const attended = await controller.begin(null, order);
  /** To its proved end. */
  const end = async () => {
    await controller.work();
    await attended.first;
    expect(place.invocation().commands).toBe("stopped");
  };
  return { ...place, ...controller, ...attended, end };
}
const message = (id: string, change: Partial<CountedMessage & { delegation: string }> = {}) => ({
  session: "s",
  id,
  costMicroUsd: 1000,
  delivers: false,
  delegation: null,
  ...change,
});

describe("the end of a turn", () => {
  test("with a result: it is recorded, the time stops, and no tool works any more", async () => {
    const output = { summary: "Done." };
    const place = await working([{ say: "I begin." }, { deliver: output }]);
    await place.first;
    expect(place.occurrence()).toMatchObject({
      delivery: { number: 1, output, judgement: null },
      isAttemptOpen: true,
      spent: { seconds: 0, costMicroUsd: 20_000 },
    });
    expect(place.invocation()).toMatchObject({ end: null, turns: [{ from: start, to: start }] });
    // The process lives, and waits for the judgement.
    expect(place.machine.processes.get("i1")!.isAlive).toBe(true);
    expect(place.objects()).toEqual(["invocation/i1"]);
    expect(place.plan("invocation/i1").due).toEqual([]);
    await flush();
    expect(place.alarms()).toBe(0);
    await place.clock.advance(minutes(200));
    expect(place.occurrence().spent.seconds).toBe(0);
    expect(place.unrecordedMs()).toBe(0);
    const call = { tool: "bash", delegation: null, inScript: false };
    expect(await place.host.beginCall(call)).toMatchObject({ kind: "refused" });

    // Sent back, it works in another turn.
    await place.turn({ kind: "correct", text: "Again." }, forAWhile());
    expect(place.occurrence().delivery).toEqual({ number: 2, output, judgement: null });
    expect(place.invocation().turns).toHaveLength(2);
    // Now it has no balance for one more.
    place.runs.update("r1", (run) => ({ ...run, reserve: { ...run.reserve, costMicroUsd: 1 } }));
    await place.turn({ kind: "correct", text: "Again." }, forAWhile());
    expect(place.invocation().turns).toHaveLength(2);
    expect(place.invocation().end).toMatchObject({ cause: "reserve-cost" });
    expect(place.occurrence().spent.costMicroUsd).toBe(40_000);
  });

  test("without one: an empty delivery", async () => {
    const place = await working([{ say: "I am done." }]);
    await place.first;
    expect(place.occurrence().delivery).toEqual({ number: 1, judgement: null });
    expect(place.invocation().end).toBeNull();
  });

  test("a result that comes after the end was asked for does not count", async () => {
    const place = factory([{ act: async () => controller.require() }, { say: "I am done." }]);
    const controller = place.controller();
    const { first } = await controller.begin();
    await first;
    expect(place.occurrence().delivery).toBeNull();
    // Its time ends with the process.
    expect(place.invocation()).toMatchObject({ end: { cause: "level" }, turns: [{ to: null }] });
  });

  test("the process ends: the attempt fails, and only the log has its words", async () => {
    const place = await working([{ die: true }]);
    await place.end();
    expect(place.invocation().end).toMatchObject({ cause: "agent-ended" });
    expect(place.woken).toEqual(["invocation/i1"]);
    expect(place.log.mock.calls).toEqual([
      [{ code: "agent-ended", invocation: "i1", text: "It ended." }],
    ]);
    expect(JSON.stringify([...place.kept.runs])).not.toContain("It ended.");
    expect(place.occurrence().isAttemptOpen).toBe(false);
  });

  test("it stops, and nobody asked it to", async () => {
    const place = await working([hangs]);
    const agent = place.machine.processes.get("i1")!;
    expect(agent.isAlive).toBe(true);
    place.halt();
    await place.first;
    expect(place.invocation().end).toMatchObject({ cause: "agent-ended" });
  });

  test("the Controller stops: the turn is left as it was, and nothing more is recorded", async () => {
    const place = await working([bash]);
    await place.clock.advance(1000);
    const before = place.run();
    const { host, fall, first } = place;
    // From here on the record is closed, and to read it throws.
    fall();
    await first;
    const answers = [
      host.counted([message("m1")]).then(() => "counted"),
      host.beginCall({ tool: "bash", delegation: null, inScript: false }),
    ];
    expect(await Promise.race([...answers, flush()])).toBeUndefined();
    await place.clock.advance(minutes(10));
    place.recheck();
    expect(place.run()).toBe(before);
    expect(place.kept.counted.size).toBe(1);
  });
});

test("the Controller stops while the sandbox is asked about: nothing is recorded", async () => {
  const place = await working([hangs]);
  await place.host.beginCall({ tool: "read", delegation: null, inScript: false });
  const situation = Promise.withResolvers<{ kind: "verifying" }>();
  const read = { call: "i1/1", path: "/x" };
  const verify = vi.spyOn(place.situation, "verify").mockReturnValue(situation.promise);
  place.operation.disconnect("sb1");
  const asked = place.host.readFile(read);
  await vi.waitFor(() => expect(verify).toHaveBeenCalled());
  // And another file is on its way.
  const late = Promise.withResolvers<{ kind: "unreachable" }>();
  vi.spyOn(place.operation, "readFile").mockReturnValueOnce(late.promise);
  const other = place.host.readFile(read);
  const before = place.run();
  place.fall();
  late.resolve({ kind: "unreachable" });
  expect(await other).toMatchObject({ kind: "failed" });
  situation.resolve({ kind: "verifying" });
  expect(await asked).toMatchObject({ kind: "failed" });
  expect(place.run()).toBe(before);
});

describe("no alarm is left", () => {
  test("once the Controller stops, also after the turn", async () => {
    const { alarms, stopping } = await working([hangs]);
    expect(alarms()).toBe(1);
    stopping.abort();
    await flush();
    expect(alarms()).toBe(0);
    const ending = await working([hangs]);
    ending.machine.processes.get("i1")!.isStuck = true;
    ending.halt();
    await ending.first;
    await flush();
    // Its time goes on with the process.
    expect(ending.alarms()).toBe(1);
    ending.stopping.abort();
    await flush();
    expect(ending.alarms()).toBe(0);
  });
  test("once the process ended", async () => {
    const { alarms, require, end } = await working([hangs]);
    require();
    await end();
    await flush();
    expect(alarms()).toBe(0);
  });
});

describe("nothing begins", () => {
  test("once the end was asked for: neither a process nor a turn", async () => {
    const place = factory([hangs]);
    const { supervise, require } = place.controller();
    const attended = supervise(ofFirst);
    require();
    expect(attended.create(orderOf(null))).toBeNull();
    await attended.turn({ kind: "correct", text: "x" }, forAWhile());
    expect(place.machine.processes.size).toBe(0);
    expect(place.invocation().turns).toEqual([]);
  });
  test("once it was told to stop, before the record says so", () => {
    const place = factory([hangs]);
    const attended = place.controller().supervise(ofFirst);
    attended.halt();
    expect(attended.create(orderOf(null))).toBeNull();
    expect(place.machine.processes.size).toBe(0);
  });
  test("a turn, between the process and the order to stop", async () => {
    const place = factory([hangs]);
    const { supervise, require } = place.controller();
    const attended = supervise(ofFirst);
    expect(await attended.create(orderOf(null))).toMatchObject({ kind: "ready" });
    await attended.turn({ kind: "correct", text: "x" }, AbortSignal.abort());
    require();
    await attended.turn({ kind: "correct", text: "x" }, forAWhile());
    expect(place.invocation().turns).toEqual([]);
  });
});

describe("a defect while it attends the agent", () => {
  const broken = new Error("the disk is full");
  test("ends the work, keeps the attempt, and is thrown", async () => {
    const place = await working([hangs]);
    vi.spyOn(place.operation, "readFile").mockRejectedValueOnce(broken);
    const { host, first } = place;
    await host.beginCall({ tool: "read", delegation: null, inScript: false });
    // The channel hears it too, and kills the process.
    await expect(host.readFile({ call: "i1/1", path: "/x" })).rejects.toBe(broken);
    await expect(first).rejects.toBe(broken);
    expect(place.invocation().end).toMatchObject({ cause: "internal-failure" });
    await place.work();
    expect(place.occurrence().isAttemptOpen).toBe(true);
  });
  test("when the end cannot be recorded either, both are told, and the agent stops", async () => {
    const place = factory([hangs]);
    const writes = { done: 0, last: Number.POSITIVE_INFINITY };
    const { host, first } = await place.controller(writes).begin();
    writes.last = writes.done;
    await expect(host.counted([message("m1")])).rejects.toThrow("the process fell");
    await expect(first).rejects.toMatchObject({
      name: "SuppressedError",
      suppressed: { message: "the process fell" },
    });
    await vi.waitFor(() => expect(place.machine.processes.get("i1")!.isAlive).toBe(false));
  });
});

describe("the time of a turn", () => {
  test("is recorded each minute, and counts once until the process ends", async () => {
    const place = await working([bash]);
    await place.clock.advance(minutes(2) + 30_000);
    expect(place.occurrence().spent.seconds).toBe(120);
    expect(place.invocation().turns).toEqual([
      { from: start, to: null, markedAt: "2026-12-30T10:02:00.000Z" },
    ]);
    expect(place.unrecordedMs()).toBe(30_000);
    place.machine.processes.get("i1")!.isDeaf = true;
    place.require();
    await place.work();
    await place.first;
    // 30 s until it was killed.
    expect(place.occurrence().spent.seconds).toBe(180);
    await place.clock.advance(minutes(5));
    expect(place.occurrence().spent.seconds).toBe(180);
  });

  test("the calendar that jumps changes nothing", async () => {
    const place = await working([hangs], { limits: { ...occurrence().limits, minutes: 5 } });
    await place.clock.advance(minutes(2));
    // As after the machine slept.
    place.clock.set("2026-12-31T10:00:00.000Z");
    await place.clock.advance(minutes(2));
    expect(place.invocation().end).toBeNull();
    place.clock.set("2026-12-30T09:00:00.000Z");
    await place.clock.advance(minutes(1) - 1);
    expect(place.invocation().end).toBeNull();
    await place.clock.advance(1);
    expect(place.invocation().end).toMatchObject({ cause: "occurrence-time" });
    await place.end();
    expect(place.occurrence().spent.seconds).toBe(300);
  });

  test.each([
    ["occurrence-time", { minutes: 180 }, "time-exhausted"],
    ["reserve-time", { minutes: 60 }, "reserve-exhausted"],
  ] as const)("ends at the limit, and not before: `%s`", async (cause, change, code) => {
    // 90 minutes for the activity, and one hour spent.
    const place = await working([bash], { spent: { ...nothing, seconds: 3500 } });
    const { run } = place;
    place.runs.update("r1", (current) => ({
      ...current,
      reserve: { ...current.reserve, ...change },
    }));
    place.recheck();
    const left = cause === "occurrence-time" ? 1900 : 100;
    await place.clock.advance(left * 1000 - 1);
    expect(place.invocation().end).toBeNull();
    await place.clock.advance(1);
    expect(place.invocation().end).toMatchObject({ cause });
    expect(place.woken).toEqual(["invocation/i1"]);
    await place.end();
    expect(place.occurrence().spent.seconds).toBe(3500 + left);
    expect(run().stops).toMatchObject([{ causes: [{ code }] }]);
  });

  test("what is left of the time is less than a millisecond, from a sum of fractions: it still ends", async () => {
    const seconds = 325.03;
    const place = await working([bash], { spent: { ...nothing, seconds } });
    await place.clock.advance(minutes(90) - seconds * 1000 + 1);
    expect(place.invocation().end).toMatchObject({ cause: "occurrence-time" });
    await place.end();
  });

  test("a deaf agent goes on until it is killed, after its limit, and all of it counts", async () => {
    const place = await working([bash], { limits: { ...occurrence().limits, minutes: 1 } });
    Object.assign(place.machine.processes.get("i1")!, { isDeaf: true, isStuck: true });
    await place.clock.advance(minutes(3) + 1000);
    expect(place.occurrence().spent.seconds).toBe(180);
    place.machine.processes.get("i1")!.isStuck = false;
    await place.end();
    expect(place.occurrence().spent.seconds).toBe(181);
  });

  test("the end that somebody asked for, and did not tell, arrives in a minute", async () => {
    const place = await working([hangs]);
    place.require();
    await place.clock.advance(minutes(1));
    await place.first;
    expect(place.woken).toEqual(["invocation/i1"]);
    expect(place.invocation().end).toEqual({ at: start, cause: "level" });
  });
});

describe("what the messages cost", () => {
  const spent = (costMicroUsd: number) => ({ spent: { ...nothing, costMicroUsd } });
  const limit = 12_500_000;
  const say = (costMicroUsd: number | null): Move => ({ costMicroUsd, say: "Now I test." });

  test.each([
    ["one less than the limit goes on", 999, null],
    ["at the limit", 1000, "occurrence-cost"],
    ["one more", 1001, "occurrence-cost"],
  ] as const)("%s", async (_name, cost, cause) => {
    const place = await working([{ ...bash, costMicroUsd: cost }], spent(limit - 1000));
    expect(place.occurrence().spent.costMicroUsd).toBe(limit - 1000 + cost);
    expect(place.commands()).toEqual(cause ? [] : ["npm test"]);
    expect(place.invocation().end?.cause ?? null).toBe(cause);
  });

  test("the message that crosses the limit counts, and what it calls does not run", async () => {
    const place = await working([{ ...bash, costMicroUsd: 2000 }], spent(limit - 1000));
    await place.end();
    expect(place.occurrence().spent).toEqual({ ...nothing, costMicroUsd: limit + 1000 });
    expect(place.commands()).toEqual([]);
    expect(place.run().stops).toMatchObject([{ causes: [{ code: "cost-exhausted" }] }]);
  });

  test("the reserve ends it too", async () => {
    const place = factory([say(1000), hangs]);
    place.kept.runs.set("r1", {
      ...place.run(),
      reserve: { version: 1, minutes: 180, costMicroUsd: 1000 },
    });
    await (
      await place.controller().begin()
    ).first;
    expect(place.invocation().end).toMatchObject({ cause: "reserve-cost" });
  });

  test("the one that brings the result is not judged by the limit", async () => {
    const place = await working([{ deliver: "Done.", costMicroUsd: 5000 }], spent(limit - 1000));
    await place.first;
    expect(place.invocation().end).toBeNull();
    expect(place.occurrence()).toMatchObject({
      delivery: { output: "Done." },
      ...spent(limit + 4000),
    });
    // Told again after the turn, it still ends nothing.
    await place.host.counted([message("m9")]);
    expect(place.invocation().end).toBeNull();
  });

  test("a turn that goes on after it is judged again, by its cost too", async () => {
    const place = await working([hangs], spent(limit - 1000));
    await place.host.counted([message("m1", { delivers: true })]);
    place.recheck();
    expect(place.invocation().end).toBeNull();
    await place.host.counted([message("m2")]);
    expect(place.invocation().end).toMatchObject({ cause: "occurrence-cost" });
  });

  test("the ones that come after the end was asked for count, once each", async () => {
    const place = await working([hangs]);
    place.require();
    place.halt();
    const late = [message("m1"), message("m1"), message("m2", { costMicroUsd: null })];
    await place.host.counted(late);
    await place.host.counted(late);
    expect(place.occurrence().spent).toEqual({
      ...nothing,
      costMicroUsd: 1000,
      unknownMessages: 1,
    });
  });

  test("an unknown cost ends nothing", async () => {
    const place = await working([say(null), hangs], spent(limit - 1));
    expect(place.invocation().end).toBeNull();
    expect(place.occurrence().spent).toEqual({
      ...nothing,
      costMicroUsd: limit - 1,
      unknownMessages: 1,
    });
  });
});

describe("a new reserve, while the agent works", () => {
  async function setting(before: Partial<Occurrence>, script: readonly Move[] = [bash]) {
    const place = await working(script, before);
    let version = 1;
    const set = async (minutesOfRun: number, costMicroUsd: number) =>
      expect(
        await place.runReserve.set({
          run: "r1",
          version: ++version,
          minutes: minutesOfRun,
          costMicroUsd,
        }),
      ).toEqual({ kind: "set" });
    return { ...place, set };
  }

  test("a little above the time spent: the agent stops when that ends", async () => {
    const place = await setting({ spent: { ...nothing, seconds: 555 } });
    await place.clock.advance(30_000);
    await place.set(10, 20_000_000);
    expect(place.invocation().end).toBeNull();
    // What is left holds from now on, and not from the next mark.
    await place.clock.advance(14_999);
    expect(place.invocation().end).toBeNull();
    await place.clock.advance(1);
    expect(place.invocation().end).toMatchObject({ cause: "reserve-time" });
    await place.end();
    expect(place.occurrence().spent.seconds).toBe(600);
  });
  test("below the time that no mark recorded: it stops at once", async () => {
    const place = await setting({ spent: { ...nothing, seconds: 590 } });
    await place.clock.advance(30_000);
    await place.set(10, 20_000_000);
    await flush();
    expect(place.invocation().end).toMatchObject({ cause: "reserve-time" });
  });
  test("below the cost: the agent stops, with its command", async () => {
    const place = await setting({});
    await place.set(180, 9999);
    expect(place.invocation().end).toMatchObject({ cause: "reserve-cost" });
    await place.end();
    expect(place.machine.processes.get("i1")!.isAlive).toBe(false);
    expect(place.run().stops).toMatchObject([{ causes: [{ code: "reserve-exhausted" }] }]);
  });
  test("bigger, the agent works longer", async () => {
    const place = await setting({ limits: { ...occurrence().limits, minutes: 500 } });
    await place.clock.advance(minutes(179));
    await place.set(181, 20_000_000);
    await place.clock.advance(minutes(2) - 1);
    expect(place.invocation().end).toBeNull();
    await place.clock.advance(1);
    expect(place.invocation().end).toMatchObject({ cause: "reserve-time" });
  });
  test("a result that waits to be judged stays", async () => {
    const place = await setting({}, [{ deliver: "Done." }]);
    await place.first;
    await place.set(0, 0);
    expect(place.invocation().end).toBeNull();
    expect(place.occurrence().delivery).toMatchObject({ output: "Done." });
  });
});

describe("the model fails", () => {
  const fail = (category: "quota" | "transient", resetsAt?: string): Move => ({
    fail: category,
    text: "API Error: 529",
    ...(resetsAt !== undefined && { resetsAt }),
  });
  const { provider, credential, model } = profile;
  test("the category decides, and only the log has the words of the provider", async () => {
    const place = await working([fail("transient")]);
    await place.first;
    expect(place.invocation().end).toEqual({
      at: start,
      cause: "provider-failed",
      agent: "builder",
      category: "transient",
    });
    expect(place.log.mock.calls).toEqual([
      [{ code: "model-failed", invocation: "i1", text: "API Error: 529" }],
    ]);
    expect(place.records.quota(profile)).toBeUndefined();
    await place.end();
    expect(JSON.stringify([...place.kept.runs])).not.toContain("529");
    expect(place.occurrence().isAttemptOpen).toBe(false);
    expect(place.run().stops).toMatchObject([
      {
        causes: [{ code: "queue-exhausted", profiles: [{ model, reason: { code: "transient" } }] }],
      },
    ]);
  });
  test("the queue changed meanwhile, or nobody can read it: from the first one, without a stop", async () => {
    for (const queues of [{ builder: [{ ...profile, model: "claude-sonnet-5-5" }] }, null]) {
      const place = await working([fail("transient")]);
      place.modelQueue.queues = queues;
      await place.end();
      expect(place.occurrence()).toMatchObject({ isAttemptOpen: false, queue: null });
      expect(place.run().stops).toEqual([]);
    }
  });
  test("without quota: the attempt goes on, and every run knows until when", async () => {
    const place = await working([fail("quota", "2026-12-30T15:00:00.000Z")]);
    await place.first;
    expect(place.quotas.until(profile)).toBe("2026-12-30T15:01:00.000Z");
    // Only that model, of that account.
    for (const other of [{ provider: "x" }, { credential: "x" }, { model: "x" }])
      expect(place.quotas.until({ provider, credential, model, ...other })).toBeNull();
    await place.end();
    expect(place.occurrence().isAttemptOpen).toBe(true);
    expect(place.run().stops).toEqual([]);
    place.clock.set("2026-12-30T15:01:00.000Z");
    expect(place.quotas.until(profile)).toBeNull();
  });
  test("a clock that goes back is not a longer wait, and that is recorded", async () => {
    const place = await working([fail("quota")]);
    await place.first;
    place.clock.set("2026-12-30T08:00:00.000Z");
    expect(place.quotas.until(profile)).toBe("2026-12-30T09:00:00.000Z");
    place.clock.set("2026-12-30T08:59:59.000Z");
    expect(place.quotas.until(profile)).toBe("2026-12-30T09:00:00.000Z");
    expect(place.records.quota(profile)).toMatchObject({ failedAt: "2026-12-30T08:00:00.000Z" });
  });
});

describe("the delegations", () => {
  const other: Profile = { ...profile, name: "second", model: "claude-sonnet-5-5" };
  const offer = (each: Profile, reason?: string): AgentOrder["profile"] => ({
    profile: each,
    credential: secret,
    unavailable:
      reason === undefined ? null : { advances: false, fact: { code: "x", text: reason } },
  });
  const delegating = async (...queue: readonly AgentOrder["profile"][]) => {
    const [reviewer] = orderOf(null).delegates;
    const place = await working([hangs], {}, { delegates: [{ ...reviewer!, queue }] });
    const begin = async () => await place.host.beginDelegation({ agent: "reviewer" });
    const fail = async (category: "quota" | "request" | "transient", resetsAt = null) =>
      await place.host.nextProfile({
        delegation: "d1",
        failure: { category, text: "x", resetsAt },
      });
    const first = async () => await place.host.nextProfile({ delegation: "d1", failure: null });
    return { ...place, begin, fail, use: first };
  };

  test("are recorded from the beginning to the end, and what they cost is of the activity", async () => {
    const place = await delegating(offer(profile));
    expect(await place.begin()).toEqual({ kind: "begun", delegation: "d1" });
    const begun = { id: "d1", agent: "reviewer", from: start, to: null, outcome: null };
    expect(place.invocation().delegations).toEqual([{ ...begun, profile: null, session: null }]);
    expect(await place.use()).toEqual({ kind: "use", index: 0 });
    await place.host.counted([message("m1", { delegation: "d1" })]);
    expect(place.occurrence().spent.costMicroUsd).toBe(1000);
    await place.clock.advance(1000);
    await place.host.endDelegation({ delegation: "d1", outcome: "completed" });
    const ended = { ...begun, to: "2026-12-30T10:00:01.000Z", outcome: "completed", profile };
    expect(place.invocation().delegations).toEqual([{ ...ended, session: null }]);
    // What ended does not end again.
    await place.host.endDelegation({ delegation: "d1", outcome: "failed" });
    expect(place.invocation().delegations).toEqual([{ ...ended, session: null }]);
  });

  test("as many as the Configuration lets, in the order in which they ask", async () => {
    const place = await delegating(offer(profile));
    const answers: string[] = [];
    const ask = async (name: string) => {
      const answer = await place.begin();
      answers.push(`${name} ${answer.kind === "begun" ? answer.delegation : answer.kind}`);
    };
    const asked = ["a", "b", "c", "d", "e"].map(ask);
    await flush();
    expect(answers).toEqual(["a d1", "b d2"]);
    await place.host.endDelegation({ delegation: "d2", outcome: "failed" });
    await flush();
    expect(answers.slice(2)).toEqual(["c d3"]);
    // The team changed it meanwhile.
    place.harnessSettings.values = { piRetries: 5, simultaneousDelegations: 1 };
    await place.host.endDelegation({ delegation: "d1", outcome: "completed" });
    await flush();
    expect(answers).toHaveLength(3);
    place.halt();
    await Promise.all(asked);
    expect(answers.slice(3)).toEqual(["d refused", "e refused"]);
    expect(place.invocation().delegations).toHaveLength(3);
  });

  test("the order to stop comes while the ceiling is read", async () => {
    const place = await delegating(offer(profile));
    const asked = place.begin();
    place.require();
    expect(await asked).toMatchObject({ kind: "refused" });
    expect(place.invocation().delegations).toEqual([]);
  });

  test("without a Configuration, it is a defect", async () => {
    const place = await delegating(offer(profile));
    place.harnessSettings.values = null;
    await expect(place.begin()).rejects.toThrow("no Configuration");
    await expect(place.first).rejects.toThrow("no Configuration");
  });

  test("a profile that fails gives its place to the next one, until none is left", async () => {
    const place = await delegating(offer(profile), offer(other));
    await place.begin();
    expect(await place.use()).toEqual({ kind: "use", index: 0 });
    expect(await place.fail("transient")).toEqual({ kind: "use", index: 1 });
    expect(place.invocation().delegations).toMatchObject([{ profile: other }]);
    expect(await place.fail("transient")).toMatchObject({ kind: "over" });
    // The queue of the activity, and its attempt, are the same.
    expect(place.occurrence()).toMatchObject({ isAttemptOpen: true, queue: { index: 0 } });
    expect(place.invocation().end).toBeNull();
  });

  test("without quota, the next one takes its place, and every run knows it", async () => {
    const place = await delegating(offer(profile), offer(other));
    await place.begin();
    await place.use();
    expect(await place.fail("quota")).toEqual({ kind: "use", index: 1 });
    expect(place.quotas.until(profile)).toBe("2026-12-30T11:00:00.000Z");
  });

  test("a request that was refused goes to no other model", async () => {
    const place = await delegating(offer(profile), offer(other));
    await place.begin();
    await place.use();
    expect(await place.fail("request")).toMatchObject({ kind: "over" });
  });

  test("a profile whose access was refused is skipped, and says why when it is the last", async () => {
    const reason = "another Anthropic login is in use by this process";
    const place = await delegating(offer(profile, "x"), offer(other));
    await place.begin();
    expect(await place.use()).toEqual({ kind: "use", index: 1 });
    const none = await delegating(offer(profile, `${reason}.`));
    await none.begin();
    // It goes in the middle of a sentence.
    expect(await none.use()).toEqual({ kind: "over", text: reason });
    expect(none.invocation().delegations).toMatchObject([{ profile: null }]);
  });

  const unanswered = async (asked: Promise<unknown>) =>
    expect(await Promise.race([asked, flush()])).toBeUndefined();

  const { provider, credential, model } = profile;
  const account = { provider, credential, model };
  test("without quota: the invocation ends, and the attempt waits with the position it had", async () => {
    const place = await delegating(offer(profile));
    await place.begin();
    await place.begin();
    await place.host.endDelegation({ delegation: "d2", outcome: "completed" });
    await place.use();
    await unanswered(place.fail("quota"));
    expect(place.invocation().end).toEqual({
      at: start,
      cause: "delegate-quota",
      agent: "reviewer",
      queue: "queue of reviewer",
      models: [account],
    });
    expect(place.quotas.until(profile)).toBe("2026-12-30T11:00:00.000Z");
    expect(place.woken).toEqual(["invocation/i1"]);
    await place.end();
    expect(place.occurrence()).toMatchObject({
      attempt: 2,
      isAttemptOpen: true,
      queue: { index: 0, tried: [] },
      waiting: { kind: "quota", agent: "reviewer", queue: "queue of reviewer", models: [account] },
    });
    expect(place.run().stops).toEqual([]);
    expect(place.invocation().delegations).toMatchObject([
      { outcome: "interrupted", to: expect.any(String) },
      { outcome: "completed" },
    ]);
  });

  test("another run spent the quota: it is not asked again", async () => {
    const place = await delegating(offer(profile), offer(other));
    const until = "2026-12-30T12:00:00.000Z";
    place.records.keepQuota(profile, { failedAt: start, until });
    await place.begin();
    expect(await place.use()).toEqual({ kind: "use", index: 1 });
    // One of the queue comes back, and the agent waits for it.
    await unanswered(place.fail("transient"));
    expect(place.invocation().end).toMatchObject({ cause: "delegate-quota", models: [account] });
  });

  test("once the end was asked for, no other model begins", async () => {
    const place = await delegating(offer(profile));
    await place.begin();
    place.require();
    await unanswered(place.use());
    expect(place.invocation().delegations).toMatchObject([{ profile: null }]);
  });

  test("one that is not open is a defect", async () => {
    const place = await delegating(offer(profile));
    await expect(place.use()).rejects.toThrow("d1 is not open");
    await expect(place.first).rejects.toThrow("d1 is not open");
  });
});

describe("a fall after each write of a turn", () => {
  const commands = ["npm ci", "npm test"];
  const [install, check] = commands.map((command): Move => ({
    calls: [{ tool: "bash", input: { command } }],
  }));
  const review: Move = {
    delegate: "reviewer",
    prompt: "Review.",
    turn: [{ calls: [{ tool: "bash", input: { command: "git diff" } }], costMicroUsd: 300 }],
  };
  async function until(last: number) {
    const passes: Move = { act: async () => await place.clock.advance(90_000) };
    const place = factory([install!, passes, review, check!, { deliver: "Done." }]);
    for (const command of [...commands, "git diff"]) place.results.set(command, { exitCode: 0 });
    const writes = { done: 0, last };
    const { first } = await place.controller(writes).begin();
    // An agent whose Controller fell waits for its answers for ever.
    await Promise.race([first.catch(() => undefined), through(place.clock)]);
    return { place, writes };
  }
  const through = async (clock: { advance(ms: number): Promise<void> }) => {
    for (let step = 0; step < 20; step++) await clock.advance(0);
  };

  test("counts each message once, repeats no command and closes every delegation", async () => {
    const { place: whole, writes } = await until(Number.POSITIVE_INFINITY);
    expect(whole.occurrence().delivery).toEqual({ number: 1, output: "Done.", judgement: null });
    expect(whole.occurrence().spent).toEqual({ ...nothing, seconds: 90, costMicroUsd: 40_300 });
    expect(writes.done).toBeGreaterThanOrEqual(18);
    for (let last = 1; last <= writes.done; last++) {
      const { place } = await until(last);
      // The Controller after it, with the agent still alive.
      const after = place.controller();
      await after.recover();
      while ((await after.work()) !== undefined) {
        // Until nothing is due.
      }
      const told = place
        .contents()
        .flatMap((path) => place.files.read(path).split("\n"))
        .map((line) => JSON.parse(line) as CountedMessage);
      const costs = told.reduce((total, { costMicroUsd }) => total + costMicroUsd!, 0);
      const { spent, delivery } = place.occurrence();
      expect(spent.costMicroUsd).toBe(costs);
      expect(place.kept.counted.size).toBe(told.length);
      expect(new Set(place.commands()).size).toBe(place.commands().length);
      expect(spent.seconds).toBeLessThanOrEqual(delivery ? 90 : 150);
      const { delegations, commands: proof } = place.invocation();
      expect(delegations.every(({ to, outcome }) => to !== null && outcome !== null)).toBe(true);
      expect(proof).toBe("stopped");
      // What went out is known, also when no answer came.
      const calls = place.kept.calls.get("i1") ?? [];
      const asked = calls.filter(({ tool }) => tool === "bash").length;
      expect(place.commands().length).toBeLessThanOrEqual(asked);
    }
  });
});
