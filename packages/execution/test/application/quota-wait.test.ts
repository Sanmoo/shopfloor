import { expect, test, vi } from "vitest";
import type { Occurrence, QuotaWait, Run } from "../../src/domain/run.ts";
import { stopForDefect } from "../../src/domain/stops.ts";
import { modelKey } from "../doubles/records.ts";
import { occurrence, profile } from "../invocation.ts";
import { type Place, preparing, start } from "./preparing.ts";

const other = { ...profile, model: "claude-haiku-5-5" };
const until = "2026-12-30T15:01:00.000Z";
const hour = 60 * 60_000;
const place = { id: "own", index: 1, tried: [], withoutQuota: [] };

/** At 10:00, `r1` waits until 15:01 for the models of one of its agents. */
async function waiting(
  { agent = "builder", ...change }: Partial<QuotaWait> = {},
  known: Partial<Occurrence> = {},
  run: Partial<Run> = {},
) {
  const world = preparing({ allocation: null, ...run });
  world.kept.quotas.set(modelKey(profile), { failedAt: start, until });
  world.kept.quotas.set(modelKey(other), { failedAt: start, until: "2026-12-30T14:01:00.000Z" });
  world.modelQueue.queues = { builder: [profile, other], "spec-reviewer": [profile] };
  const offered = await world.modelQueue.current({ agent });
  const queue = offered.kind === "offered" ? offered.id : "";
  const wait: QuotaWait = {
    kind: "quota",
    since: start,
    agent,
    queue,
    models: [profile],
    ...change,
  };
  world.set({ occurrences: [occurrence({ queue: null, waiting: wait, ...known })] });
  const wake = vi.fn<() => void>();
  world.bell.wake = wake;
  return { ...world, ...comparer(world), wake };
}
function comparer({ controller, clock }: Pick<Place, "controller" | "clock">) {
  const { compare, retryQuota, look } = controller();
  return {
    retryQuota,
    work: look,
    /** What is due now, once, as the loop does it. */
    async compare() {
      if (compare.objects().length === 0) return;
      for (const each of compare.plan(clock.now()).due)
        await each.run(new AbortController().signal);
    },
  };
}

test("the quota of one of the models is back: it goes on in the same attempt, and only once", async () => {
  const world = await waiting({ models: [profile, other] });
  const before = world.run();
  await world.compare();
  await world.clock.advance(4 * hour);
  await world.compare();
  expect(world.run()).toBe(before);
  expect(world.wake).not.toHaveBeenCalled();
  await world.clock.advance(60_000);
  await world.compare();
  expect(world.occurrence()).toEqual({
    ...before.occurrences[0]!,
    waiting: null,
    since: "2026-12-30T14:01:00.000Z",
  });
  expect(world.wake).toHaveBeenCalledOnce();
  await world.clock.advance(60_000);
  await world.compare();
  expect(world.wake).toHaveBeenCalledOnce();
  // Only now it needs an environment.
  await world.work();
  expect(world.run().need).not.toBeNull();
});

test("the second model was in use when the quota ended, and the queue changes and changes back: it begins from the first one", async () => {
  const world = await waiting();
  const { queues } = world.modelQueue;
  const offered = await world.modelQueue.current({ agent: "builder" });
  const inUse = { ...place, id: offered.kind === "offered" ? offered.id : "" };
  world.set({ allocation: "a1", occurrences: [occurrence({ queue: inUse })] });
  await world.work();
  expect(world.occurrence().waiting).toMatchObject({ kind: "quota" });
  world.modelQueue.queues = { builder: [{ ...profile, model: "claude-sonnet-5-6" }] };
  await world.compare();
  expect(world.occurrence().waiting).toBeNull();
  world.modelQueue.queues = queues;
  await world.clock.advance(6 * hour);
  await world.work();
  expect(world.occurrence().queue).toMatchObject({ id: inUse.id, index: 0 });
});

test.each([
  ["the agent has another queue", { builder: [other] }],
  ["the agent is not there any more", {}],
])("%s: it goes on at once, whatever the quota", async (_name, queues) => {
  const world = await waiting();
  world.modelQueue.queues = queues;
  await world.compare();
  expect(world.occurrence().waiting).toBeNull();
});

test("nothing is applied: nobody knows its queue, and it still goes on when the quota is back", async () => {
  const world = await waiting();
  world.modelQueue.queues = null;
  await world.compare();
  expect(world.occurrence().waiting).not.toBeNull();
  await world.clock.advance(6 * hour);
  await world.compare();
  expect(world.occurrence().waiting).toBeNull();
});

test("for an agent that it called: only the queue of that agent counts, and its own place does not change", async () => {
  const world = await waiting({ agent: "spec-reviewer" }, { queue: place });
  world.modelQueue.queues = { builder: [other], "spec-reviewer": [profile] };
  await world.compare();
  expect(world.occurrence().waiting).not.toBeNull();
  world.modelQueue.queues = { builder: [other], "spec-reviewer": [other] };
  await world.clock.advance(60_000);
  await world.compare();
  expect(world.occurrence()).toMatchObject({ waiting: null, queue: place });
});

test("the clock of the machine jumps back: the wait is as long as it was, and not longer", async () => {
  const world = await waiting();
  world.clock.set("2026-12-29T10:00:00.000Z");
  await world.compare();
  await world.clock.advance(5 * hour);
  await world.compare();
  expect(world.occurrence().waiting).not.toBeNull();
  await world.clock.advance(60_000);
  await world.compare();
  expect(world.occurrence().waiting).toBeNull();
});

test("nothing is left of a limit: it stops for that at once, and goes on waiting", async () => {
  const world = await waiting();
  await world.compare();
  expect(world.run().stops).toEqual([]);
  const { runReserve, stopActs } = world.controller();
  await runReserve.set({ run: "r1", version: 2, minutes: 0, costMicroUsd: 1 });
  world.wake.mockClear();
  await world.clock.advance(60_000);
  await world.compare();
  expect(world.run()).toMatchObject({
    stops: [{ position: null, causes: [{ code: "reserve-exhausted" }] }],
    occurrences: [{ waiting: { kind: "quota" } }],
  });
  const stopped = world.run();
  await world.clock.advance(60_000);
  await world.compare();
  expect(world.run()).toBe(stopped);
  expect(world.wake).toHaveBeenCalledOnce();
  // The quota comes back, and nothing begins until somebody resolves it.
  await world.clock.advance(6 * hour);
  await world.compare();
  expect(world.occurrence().waiting).toBeNull();
  expect(await world.work()).toBeNull();
  await runReserve.set({ run: "r1", version: 3, minutes: 60, costMicroUsd: 1 });
  await stopActs.proceed({ run: "r1", stop: world.run().stops[0]!.stop, act: "act-1" });
  expect(await world.work()).toBe(60);
});

test("the work also broke, and nothing is left of a limit: that is not hidden by the defect", async () => {
  const world = await waiting();
  const failed = { operation: "run-activity", times: 6 } as const;
  world.set(stopForDefect(world.run(), "0", failed, { now: start, newId: () => "p1" }));
  const { runReserve } = world.controller();
  await runReserve.set({ run: "r1", version: 2, minutes: 0, costMicroUsd: 1 });
  await world.compare();
  expect(world.run().stops).toMatchObject([
    { causes: [{ code: "internal-failure" }] },
    { causes: [{ code: "reserve-exhausted" }] },
  ]);
});

test("the end of the run was asked for: nobody looks at its quota any more", async () => {
  const { controller } = await waiting({}, {}, { level: { version: 1, level: "ended" } });
  expect(controller().compare.objects()).toEqual([]);
});

test("a stop that nobody can look at does not keep the others waiting", async () => {
  const world = await waiting();
  const { runs } = world.kept;
  const stop = { stop: "p1", openedAt: start, position: "0", step: "build" };
  const cause = { fact: { code: "x", text: "x" }, acts: [], profiles: [], details: null };
  const nothing = { attempts: null, spent: null, limits: null };
  runs.set("r2", {
    ...world.run(),
    request: { ...world.run().request, run: "r2", unit: "u2", process: "unknown" },
    stops: [{ ...stop, causes: [{ ...cause, ...nothing, code: "queue-exhausted" }] }],
  });
  await world.clock.advance(6 * hour);
  await expect(world.compare()).rejects.toThrow("undefined");
  expect(world.occurrence().waiting).toBeNull();
});

test("it went on, and waits again, while its queue was read: what was read does not count", async () => {
  const world = await waiting();
  const current = world.modelQueue.current.bind(world.modelQueue);
  world.modelQueue.current = async (request) => {
    world.modelQueue.current = current;
    const { waiting: known } = world.occurrence();
    await world.retryQuota({ run: "r1" });
    const again = { ...known!, since: "2026-12-30T10:00:30.000Z", queue: "another" };
    world.set({ occurrences: [occurrence({ waiting: again as QuotaWait })] });
    return await current(request);
  };
  await world.compare();
  expect(world.occurrence().waiting).toMatchObject({ queue: "another" });
});

test("the team asks to try now: the quota is forgotten for everybody, in the same write", async () => {
  const world = await waiting({ models: [profile, other] });
  const second = { ...world.run(), request: { ...world.run().request, run: "r2", unit: "u2" } };
  world.kept.runs.set("r2", second);
  expect(await world.retryQuota({ run: "r1" })).toEqual({ kind: "accepted" });
  expect(world.wake).toHaveBeenCalledOnce();
  expect(world.occurrence().waiting).toBeNull();
  await world.compare();
  expect(world.kept.runs.get("r2")!.occurrences[0]!.waiting).toBeNull();
  await expect(world.retryQuota({ run: "r9" })).rejects.toThrow("r9 never started");
});
