import { describe, expect, test, vi } from "vitest";
import { requireEnd, requireEndOf } from "../../src/domain/cessation.ts";
import type { RequiredEnd } from "../../src/domain/invocation.ts";
import type { Move } from "../doubles/agent-script.ts";
import { sessionsInMemory } from "../doubles/kept-sessions.ts";
import { endless } from "../doubles/writes.ts";
import { profile, sandbox } from "../invocation.ts";
import { factory, flush, secret, start } from "./ceasing.ts";

const bash: Move = { calls: [{ tool: "bash", input: { command: "npm test" } }] };
const reads: Move = { calls: [{ tool: "readTracker", input: { reference: "7" } }] };
const hangs: Move = { hang: true };
const seconds = (instant: string) => Temporal.Instant.from(start).until(instant).total("seconds");

/** What ends in every case: nothing runs, the session is kept once and no access is open. */
function expectOver(place: ReturnType<typeof factory>, cause: string, commands = "stopped") {
  const { machine, grants, contents, invocation, occurrence, files, kept } = place;
  expect(machine.processes.get("i1")?.isAlive ?? false).toBe(false);
  expect([...grants.granted]).toEqual([]);
  expect(invocation()).toMatchObject({ end: { cause }, endedAt: expect.any(String), commands });
  expect(contents()).toEqual([`contents/${occurrence().session?.digest}`]);
  expect([...files.texts.keys()].filter((path) => path.startsWith("records/"))).toEqual([]);
  expect(JSON.stringify([...kept.runs, ...kept.calls])).not.toContain(secret);
}

test("an agent that nobody asked to end goes on", async () => {
  const { controller, machine } = factory([hangs]);
  const { begin, objects, plan, work } = controller();
  await begin();
  expect(objects()).toEqual(["invocation/i1"]);
  expect(plan("invocation/i1")).toEqual({ due: [] });
  expect(plan("invocation/i9")).toEqual({ due: [] });
  expect(await work()).toBeUndefined();
  expect(machine.processes.get("i1")!.isAlive).toBe(true);
});

test("it stops when asked, with its command interrupted, and is counted to the last message", async () => {
  const place = factory([{ say: "I begin." }, bash]);
  const { begin, require, objects, plan, work, supervisors } = place.controller();
  await begin();
  await place.clock.advance(90_000);
  require();
  const mark = () => plan("invocation/i1").due.map(({ name, mark }) => ({ name, mark }));
  expect(mark()).toEqual([{ name: "cease", mark: "2026-12-30T10:01:30.000Z" }]);
  expect(mark()).toEqual(mark());

  // It does not wait for 30 s.
  expect(await work()).toEqual({ again: undefined, took: 250 });
  expectOver(place, "level");
  expect(place.commands()).toEqual(["npm test"]);
  expect(place.invocation()).toMatchObject({
    calls: [{ tool: "bash", count: 1 }],
    session: "session-1",
  });
  expect(place.occurrence()).toMatchObject({
    isAttemptOpen: true,
    session: { session: "session-1" },
    // The message that Pi writes when it is stopped in a command has no price.
    spent: { seconds: 90.25, costMicroUsd: 20_000, unknownMessages: 1 },
  });
  expect(supervisors.size).toBe(0);
  expect(objects()).toEqual([]);
});

test("a deaf agent is killed after 30 s, and calls nothing in between", async () => {
  const place = factory([bash, { say: "I go on." }, bash]);
  const { begin, require, work } = place.controller();
  await begin();
  place.machine.processes.get("i1")!.isDeaf = true;
  require();
  expect(await work()).toEqual({ again: undefined, took: 30_000 });
  // The first command was interrupted at once, and the second never began.
  expect(place.commands()).toEqual(["npm test"]);
  expectOver(place, "level");
  expect(place.occurrence().spent.seconds).toBe(30);
});

test.each(["delivered", "output-rejected"] as const)(
  "one that has nothing more to do (%s) is killed after 5 s",
  async (cause) => {
    const place = factory([hangs]);
    const { begin, runs, work } = place.controller();
    await begin();
    place.machine.processes.get("i1")!.isDeaf = true;
    const end = { at: start, cause, fact: { code: "wrong-result", text: "x" } } as RequiredEnd;
    runs.update("r1", (run) => requireEnd(run, end, () => true));
    expect(await work()).toEqual({ again: undefined, took: 5000 });
    expectOver(place, cause);
  },
);

test("when the Factory stops, nobody waits for the agent", async () => {
  const place = factory([bash]);
  const { begin, require, work } = place.controller();
  await begin();
  place.machine.processes.get("i1")!.isDeaf = true;
  require();
  expect(await work(AbortSignal.abort())).toEqual({ again: undefined, took: 0 });
  expectOver(place, "level");
});

describe("without the first fact, nothing ends", () => {
  test.each([
    ["the machine does not say", "isUnreadable"],
    ["the process does not end", "isStuck"],
  ] as const)("%s", async (_name, trouble) => {
    const place = factory([hangs]);
    const { begin, require, work } = place.controller();
    await begin();
    const process = place.machine.processes.get("i1")!;
    Object.assign(process, { isDeaf: true, [trouble]: true });
    require();
    // 30 s until it is killed, and 5 s to see it gone.
    expect(await work()).toEqual({ again: 60, took: 35_000 });
    await place.clock.advance(600_000);
    // It was asked and killed already.
    expect(await work()).toEqual({ again: 60, took: 5000 });
    expect(place.invocation()).toMatchObject({ goneAt: null, endedAt: null });
    expect(place.invocation().turns[0]!.to).toBeNull();
    expect(place.grants.granted.size).toBe(2);
    expect(place.contents()).toEqual([]);

    process[trouble] = false;
    expect((await work())!.again).toBeUndefined();
    expectOver(place, "level");
    // Its time goes on until it was proved gone.
    expect(place.occurrence().spent.seconds).toBe(640);
  });
});

test("without the second fact, the end waits, and the access stays open", async () => {
  const place = factory([reads]);
  const { begin, require, work } = place.controller();
  await begin();
  require();
  expect((await work())!.again).toBe(60);
  expect(place.invocation()).toMatchObject({ goneAt: expect.any(String), endedAt: null });
  expect(place.grants.granted.size).toBe(2);
  const { seconds: before } = place.occurrence().spent;

  await place.clock.advance(60_000);
  place.tool.resolve();
  await flush();
  expect((await work())!.again).toBeUndefined();
  expectOver(place, "level");
  // The time ended with the process.
  expect(place.occurrence().spent.seconds).toBe(before);
});

test("with the disk full, no access stays open, and nothing of the conversation is lost", async () => {
  const place = factory([{ say: "I begin." }, bash]);
  const { begin, require, work } = place.controller();
  await begin();
  require();
  place.files.isFull = true;
  for (const _time of ["first", "again"]) {
    await expect(work()).rejects.toThrow("ENOSPC");
    expect([...place.grants.granted]).toEqual([]);
    expect(place.invocation()).toMatchObject({ goneAt: expect.any(String), endedAt: null });
  }
  place.files.isFull = false;
  expect((await work())!.again).toBeUndefined();
  expectOver(place, "level");
  expect(place.occurrence().spent).toMatchObject({ costMicroUsd: 20_000, unknownMessages: 1 });
});

describe("without the third fact, the invocation ends, and the sandbox is not free", () => {
  async function silent() {
    const place = factory([bash]);
    const { begin, require, work } = place.controller();
    await begin();
    place.operation.disconnect("sb1");
    place.situation.situations.set("sb1", { kind: "verifying" });
    require();
    expect((await work())!.again).toBe(30);
    expectOver(place, "level", "unproven");
    expect(place.run().sandbox).toEqual(sandbox({ isSilent: true }));
    return { ...place, work };
  }

  test("until it answers", async () => {
    const { work, operation, invocation, commands, clock } = await silent();
    await clock.advance(30_000);
    operation.reconnect("sb1");
    expect((await work())!.again).toBeUndefined();
    expect(invocation().commands).toBe("stopped");
    expect(commands()).toEqual(["npm test"]);
  });

  test("alive, and it still does not answer: that proves nothing", async () => {
    const { work, situation, run } = await silent();
    situation.situations.set("sb1", { kind: "alive" });
    expect((await work())!.again).toBe(30);
    expect(run().sandbox).toEqual(sandbox());
  });

  test("until its end is proved, and then the attempt fails", async () => {
    const { work, situation, invocation, run, occurrence } = await silent();
    situation.situations.set("sb1", { kind: "ceased" });
    expect((await work())!.again).toBeUndefined();
    expect(invocation().commands).toBe("stopped");
    expect(run().sandbox).toEqual(sandbox({ isLost: true }));
    expect(occurrence().isAttemptOpen).toBe(false);
  });

  test("for 10 minutes after the end was asked for", async () => {
    const { work, invocation, clock } = await silent();
    await clock.advance(600_000 - 1000 * seconds(clock.now().toString()) - 1);
    expect((await work())!.again).toBe(30);
    await clock.advance(1);
    expect((await work())!.again).toBeUndefined();
    expect(invocation().commands).toBe("abandoned");
  });
});

test("a sandbox that fails in another way does not keep the agent alive", async () => {
  const place = factory([bash]);
  const { begin, require, work } = place.controller();
  await begin();
  place.operation.disconnect("sb1");
  // Asking about it throws.
  place.situation.situations.clear();
  require();
  await expect(work()).rejects.toThrow("there was never a sandbox");
  expectOver(place, "level", "unproven");
});

describe("a Controller that finds an invocation of another one", () => {
  test("alive: kills it at once, counts what was missing, and spends until then", async () => {
    const place = factory([bash, hangs]);
    (await place.controller().begin()).fall();
    const { path } = place.machine.processes.get("i1")!.sessions[0]!;
    const untold = { session: "session-1", id: "m9", costMicroUsd: 5, delivers: false };
    place.files.write(path, `${place.files.read(path)}\n${JSON.stringify(untold)}`);
    expect(place.occurrence().spent.costMicroUsd).toBe(10_000);
    expect(place.kept.calls.get("i1")).toHaveLength(1);
    await place.clock.advance(200_000);

    const { work, plan } = place.controller();
    expect(plan("invocation/i1").due).toMatchObject([{ mark: "without a supervisor" }]);
    expect(await work()).toEqual({ again: undefined, took: 0 });
    expectOver(place, "controller-gone");
    expect(place.commands()).toEqual(["npm test"]);
    expect(place.occurrence()).toMatchObject({
      isAttemptOpen: true,
      spent: { seconds: 200, costMicroUsd: 10_005 },
    });
    // It had no answer, and the next invocation reads that.
    expect(place.kept.calls.get("i1")).toMatchObject([{ tool: "bash", endedAt: null }]);
  });

  test("alive, and it does not end: what it spends is marked, and a clean end is not made up", async () => {
    const place = factory([hangs]);
    (await place.controller().begin()).fall();
    const process = place.machine.processes.get("i1")!;
    process.isStuck = true;
    await place.clock.advance(200_000);
    const { work } = place.controller();
    expect(await work()).toEqual({ again: 60, took: 5000 });
    expect(place.occurrence().spent.seconds).toBe(205);
    expect(place.invocation().turns[0]!.to).toBeNull();
    Object.assign(process, { isStuck: false, isAlive: false });
    await place.clock.advance(3_600_000);
    await work();
    expect(place.occurrence().spent.seconds).toBe(265);
    expectOver(place, "controller-gone");
  });

  test.for([
    { name: "60 s after the last mark", found: 3600, spent: 60, to: "2026-12-30T10:01:00.000Z" },
    { name: "now, if that is before", found: 20, spent: 20, to: "2026-12-30T10:00:20.000Z" },
  ])("dead: spends until $name, and a tool of then owes nothing", async ({ found, spent, to }) => {
    const place = factory([reads]);
    (await place.controller().begin()).fall();
    place.machine.processes.get("i1")!.isAlive = false;
    await place.clock.advance(found * 1000);
    expect(await place.controller().work()).toEqual({ again: undefined, took: 0 });
    expectOver(place, "controller-gone");
    expect(place.occurrence().spent.seconds).toBe(spent);
    expect(place.invocation().turns[0]!.to).toBe(to);
  });

  test("the machine does not say, and nobody knows until when it spent", async () => {
    const place = factory([hangs]);
    (await place.controller().begin()).fall();
    const process = place.machine.processes.get("i1")!;
    process.isUnreadable = true;
    const { work } = place.controller();
    expect((await work())!.again).toBe(60);
    expect(place.occurrence().spent.seconds).toBe(0);
  });

  test("with an end asked before the fall: the cause and the instant stay", async () => {
    const place = factory([hangs]);
    const first = place.controller();
    const { fall } = await first.begin();
    first.require("occurrence-cost");
    fall();
    await place.clock.advance(5000);
    await place.controller().work();
    expect(place.invocation().end).toEqual({ at: start, cause: "occurrence-cost" });
    expect(place.run().stops).toMatchObject([
      { stop: "stop-1", causes: [{ code: "cost-exhausted" }] },
    ]);
  });
});

test.each([
  ["the same queue: no profile is left", "q1", ["queue-exhausted"]],
  ["another one, which begins again", "q2", []],
])("the model failed before the fall, with %s", async (_name, id, stops) => {
  const place = factory([hangs]);
  const first = place.controller();
  await first.begin();
  const failed = { cause: "provider-failed", agent: "builder", category: "credits" } as const;
  first.runs.update("r1", (run) => requireEndOf(run, "i1", { at: start, ...failed }));
  vi.spyOn(place.modelQueue, "current").mockResolvedValue({
    kind: "offered",
    id,
    profiles: [profile],
  });
  await place.controller().work();
  expect(place.occurrence().isAttemptOpen).toBe(false);
  expect(
    place
      .run()
      .stops.flatMap(({ causes }) => causes)
      .map(({ code }) => code),
  ).toEqual(stops);
});

test("the model failed, and the Definition has no such agent any more", async () => {
  const place = factory([hangs]);
  const { begin, runs, work } = place.controller();
  await begin();
  const failed = { cause: "provider-failed", agent: "builder", category: "credits" } as const;
  runs.update("r1", (run) => requireEndOf(run, "i1", { at: start, ...failed }));
  place.modelQueue.queues = {};
  await work();
  expect(place.occurrence()).toMatchObject({ isAttemptOpen: false, queue: null });
});

test("an invocation that never had a process ends too, and keeps the session before it", async () => {
  const place = factory([]);
  const session = { session: "s", digest: "d" };
  place.kept.runs.set("r1", { ...place.run(), occurrences: [{ ...place.occurrence(), session }] });
  await place.controller().work();
  expect(place.invocation()).toMatchObject({ session: null, commands: "stopped", calls: [] });
  expect(place.occurrence().session).toEqual(session);
});

describe("the conversation goes on in another invocation", () => {
  async function continued(script: readonly Move[]) {
    const place = factory(script);
    const text = JSON.stringify({ session: "old", id: "m1", costMicroUsd: 7, delivers: false });
    const { sessions } = sessionsInMemory(
      { files: place.files, processes: place.machine.processes },
      endless(),
    );
    place.files.write("before", text);
    const digest = await sessions.add({ path: "before" });
    place.files.texts.delete("before");
    const occurrence = { ...place.occurrence(), session: { session: "old", digest } };
    place.kept.runs.set("r1", { ...place.run(), occurrences: [occurrence] });
    place.kept.counted.add("old/m1");
    const controller = place.controller();
    await controller.begin(`contents/${digest}`);
    controller.require();
    await controller.work();
    return { place, digest };
  }
  test("only the new messages count, and the file before it is erased", async () => {
    const { place, digest } = await continued([{ say: "I go on." }, hangs]);
    expect(place.occurrence().spent.costMicroUsd).toBe(10_000);
    expect(place.occurrence().session).toMatchObject({ session: "old" });
    expect(place.occurrence().session!.digest).not.toBe(digest);
    expectOver(place, "level");
  });
  test("without a new message, it is the same file, and it stays", async () => {
    const { place, digest } = await continued([hangs]);
    expect(place.occurrence().spent.costMicroUsd).toBe(0);
    expect(place.occurrence().session!.digest).toBe(digest);
    expectOver(place, "level");
  });
});

test("the conversations of the delegations are kept, and one copied into another counts once", async () => {
  const place = factory([
    { delegate: "reviewer", prompt: "Review.", turn: [{ say: "Fine." }] },
    hangs,
  ]);
  const { begin, require, work } = place.controller();
  await begin();
  const left = place.machine.processes.get("i1")!.sessions;
  const lost = JSON.stringify({ session: "x", id: "m1", costMicroUsd: 5, delivers: false });
  for (const { path } of left) place.files.write(path, `${place.files.read(path)}\n${lost}`);
  require();
  await work();
  const [delegated] = place.invocation().delegations;
  expect(delegated).toMatchObject({ id: "d1", session: { session: "session-2" } });
  expect(place.contents().toSorted()).toEqual(
    [place.occurrence().session!, delegated!.session!]
      .map(({ digest }) => `contents/${digest}`)
      .toSorted(),
  );
  expect(place.occurrence().spent.costMicroUsd).toBe(20_005);
});

test("a conversation cut in the middle is kept, and what it cost is what was counted", async () => {
  const place = factory([{ say: "I begin." }, hangs]);
  const { begin, require, work } = place.controller();
  await begin();
  const { path } = place.machine.processes.get("i1")!.sessions[0]!;
  place.files.write(path, '{"session":');
  require();
  await work();
  expect(place.occurrence()).toMatchObject({
    session: { session: null },
    spent: { costMicroUsd: 10_000 },
  });
  expectOver(place, "level");
});

test("a record that cannot be read holds only its run", async () => {
  const place = factory([hangs]);
  const { begin, objects, plan } = place.controller();
  await begin();
  place.kept.damaged.add("r1");
  expect(objects()).toEqual([]);
  expect(plan("invocation/i1")).toEqual({ due: [] });
});

describe("a fall after each write", () => {
  const script: readonly Move[] = [{ say: "I begin." }, bash];
  async function until(last: number, isFull: boolean) {
    const place = factory(script);
    const first = place.controller();
    await first.begin();
    await place.clock.advance(10_000);
    const writes = { done: 0, last };
    // The same supervisor attends it until the fall.
    const falling = place.controller(writes);
    falling.supervisors.set("i1", first.supervisors.get("i1")!);
    first.require();
    place.files.isFull = isFull;
    await falling.work().catch(() => undefined);
    return { place, writes };
  }

  test.each([
    ["", false, 9],
    [", and the accesses do not wait for space in the disk", true, 5],
  ])("ends with the process dead and one session kept%s", async (_name, isFull, least) => {
    const total = (await until(Number.POSITIVE_INFINITY, isFull)).writes.done;
    expect(total).toBeGreaterThanOrEqual(least);
    for (let last = 0; last <= total; last++) {
      const { place, writes } = await until(last, isFull);
      expect(writes.done).toBe(last);
      const { endedAt } = place.invocation();
      await place.clock.advance(1000);
      const after = place.controller();
      await after.recover();
      await after.work().catch(() => undefined);
      expect(place.machine.processes.get("i1")!.isAlive).toBe(false);
      expect([...place.grants.granted]).toEqual([]);
      place.files.isFull = false;
      while ((await after.work()) !== undefined) {
        // Until nothing is due.
      }
      expectOver(place, "level");
      // An end already recorded stays as it was.
      expect(place.invocation().endedAt).toBe(endedAt ?? place.invocation().endedAt);
      expect(place.commands()).toEqual(["npm test"]);
      expect(place.occurrence().spent).toMatchObject({ costMicroUsd: 20_000 });
      expect(place.occurrence().spent.seconds).toBeLessThanOrEqual(70);
      expect(place.invocation().turns[0]!.to).not.toBeNull();
      expect(place.kept.counted.size).toBeGreaterThanOrEqual(2);
    }
  });
});
