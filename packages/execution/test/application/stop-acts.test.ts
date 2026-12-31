import { expect, test, vi } from "vitest";
import type { ActOn, StopActs } from "../../src/api/stop-acts.ts";
import type { Stop, StopCause, StopCode } from "../../src/api/types.ts";
import type { Run } from "../../src/domain/run.ts";
import { resolveCauses } from "../../src/domain/stops.ts";
import { endless } from "../doubles/writes.ts";
import { occurrence } from "../invocation.ts";
import { stopFor } from "../stops.ts";
import { definition, type Place, preparing, start } from "./preparing.ts";

const on = (stop = "p1", act = "act-1"): ActOn => ({ run: "r1", stop, act });
const resolved = { kind: "done", remaining: [] };

/** The run, stopped. `p1` is the stop. */
function stopped(codes: readonly StopCode[], change: Partial<Run> = {}): Place {
  const place = preparing({ occurrences: [occurrence()], ...change });
  place.set(stopFor(place.run(), codes, { now: start, newId: () => "p1" }));
  return place;
}

type Ask = (acts: StopActs, request: ActOn) => Promise<unknown>;
const acts: readonly (readonly [keyof StopActs, StopCode, Ask])[] = [
  ["grantAttempt", "failed", (each, request) => each.grantAttempt(request)],
  ["checkAgain", "preparation-blocked", (each, request) => each.checkAgain(request)],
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
  const place = stopped(["not-preserved", "access-blocked"]);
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
