import { isDeepStrictEqual } from "node:util";
import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { ActAnswer, ActOn, StopActs } from "../src/api/stop-acts.ts";
import type { Final, StopCode, Withheld } from "../src/api/types.ts";

type Money = { readonly minutes: number; readonly costMicroUsd: number };
export type StopActsSetup = {
  /** Again over the same records, as after a restart: the Installation is not stopping anymore. */
  open: () => Promise<StopActs>;
  /** The Installation begins to stop. */
  stop: () => Promise<void>;
  /** The run stops, for these causes. Answers the identity of the stop. */
  stopRun: (run: string, causes: readonly StopCode[]) => Promise<string>;
  /** What its activity spent, and the run with it. Until then, nothing. */
  spend: (run: string, spent: Money) => Promise<void>;
  /** Of its activity, which begins with 3 attempts, 90 minutes and US$ 12.50. The whole run begins with 180 minutes and US$ 20. */
  limitsOf: (run: string) => Promise<Money & { readonly attempts: number }>;
  /** The open stops, with the causes of each one. */
  stopsOf: (
    run: string,
  ) => Promise<readonly { readonly stop: string; readonly causes: readonly StopCode[] }[]>;
  /** The work that nobody could bring from the sandbox is safe, once it is asked about again. */
  save: (run: string) => Promise<void>;
  /** The run stops because a defect kept its work from being saved: nobody knows of an episode. Answers the identity of the stop. */
  stopWithoutEpisode: (run: string) => Promise<string>;
  /** The run finishes so, with its stops as they are. Answers what it spent. */
  finish: (run: string, outcome: Final["outcome"]) => Promise<Final["spent"]>;
  /** With the Controller at work, until the run has no sandbox any more. Fails if somebody is asked to save what is in it. */
  leave: (run: string) => Promise<void>;
};

type Lacking = Extract<
  Awaited<ReturnType<StopActs["proceed"]>>,
  { readonly kind: "no-balance" }
>["lacking"];
type Name = keyof StopActs;
type Ask<Answer> = (acts: StopActs, on: ActOn) => Promise<Answer>;
const run = "r1";

/** What each act takes out, and `stays` when it leaves the cause there. */
const applies = {
  grantAttempt: {
    causes: ["attempts-exhausted", "failed", "output-invalid", "native-refused"],
    stays: false,
  },
  checkAgain: {
    causes: [
      "preparation-blocked",
      "process-unreadable",
      "access-blocked",
      "native-held",
      "internal-failure",
    ],
    stays: false,
  },
  proceed: { causes: ["time-exhausted", "cost-exhausted", "reserve-exhausted"], stays: false },
  setLimit: { causes: ["time-exhausted", "cost-exhausted"], stays: true },
  restartQueue: { causes: ["queue-exhausted"], stays: false },
  continueFromSafePoint: { causes: ["not-preserved"], stays: false },
} as const satisfies Readonly<
  Record<Name, { readonly causes: readonly StopCode[]; readonly stays: boolean }>
>;
/** With the identity of the act, another thing. */
const others: Readonly<Record<Name, Ask<{ readonly kind: string }>>> = {
  grantAttempt: (acts, on) => acts.checkAgain(on),
  checkAgain: (acts, on) => acts.proceed(on),
  proceed: (acts, on) => acts.setLimit({ ...on, limit: "minutes", value: 120 }),
  setLimit: (acts, on) => acts.setLimit({ ...on, limit: "minutes", value: 121 }),
  restartQueue: (acts, on) => acts.grantAttempt(on),
  continueFromSafePoint: (acts, on) => acts.checkAgain(on),
};

/** The cases of every act. Each one answers what the case is about. */
function casesOf<Answer extends { readonly kind: string }>(name: Name, ask: Ask<Answer>) {
  const { causes, stays } = applies[name];
  const [first] = causes;
  const isDone = (answer: Answer, cause: StopCode = first) =>
    assert.deepEqual<object>(answer, { kind: "done", remaining: stays ? [cause] : [] }, cause);
  return {
    done: {
      "each cause that it is for, and nothing of another run": async (setup: StopActsSetup) => {
        const acts = await setup.open();
        const other = await setup.stopRun("r2", [first]);
        for (const [index, cause] of causes.entries()) {
          const stop = await setup.stopRun(run, [cause]);
          const answer = await ask(acts, { run, stop, act: `act-${index}` });
          isDone(answer, cause);
          const left = stays ? [{ stop, causes: [cause] }] : [];
          assert.deepEqual(await setup.stopsOf(run), left, cause);
          if (stays) await acts.proceed({ run, stop, act: `over-${index}` });
        }
        assert.deepEqual(await setup.stopsOf("r2"), [{ stop: other, causes: [first] }]);
        return await ask(acts, { run: "r2", stop: other, act: "act-r2" });
      },
      "the same one again, also after a restart and in a stop: the same answer, and nothing more":
        async (setup: StopActsSetup) => {
          const stop = await setup.stopRun(run, [first]);
          const on = { run, stop, act: "act-1" };
          isDone(await ask(await setup.open(), on));
          const before = [await setup.limitsOf(run), await setup.stopsOf(run)];
          isDone(await ask(await setup.open(), on));
          const acts = await setup.open();
          await setup.stop();
          const answer = await ask(acts, on);
          isDone(answer);
          assert.deepEqual([await setup.limitsOf(run), await setup.stopsOf(run)], before);
          return answer;
        },
      "the same one twice at the same time": async (setup: StopActsSetup) => {
        const acts = await setup.open();
        const on = { run, stop: await setup.stopRun(run, [first]), act: "act-1" };
        const [one, other] = await Promise.all([ask(acts, on), ask(acts, on)]);
        isDone(one);
        assert.deepEqual(other, one);
        return other;
      },
      "a run or a stop that nobody knows is a defect": async (setup: StopActsSetup) => {
        const acts = await setup.open();
        const stop = await setup.stopRun(run, [first]);
        const throws = async (on: Omit<ActOn, "act">) =>
          await ask(acts, { ...on, act: "act-1" }).then(
            () => false,
            () => true,
          );
        assert.isTrue(await throws({ run: "r7", stop }));
        assert.isTrue(await throws({ run, stop: "p7" }));
        assert.isTrue(await throws({ run: "r2", stop }));
        // Nothing of them was recorded.
        return await ask(acts, { run, stop, act: "act-1" });
      },
    },
    "already-resolved": {
      "the one that opened in its place stays as it is": async (setup: StopActsSetup) => {
        const acts = await setup.open();
        const stop = await setup.stopRun(run, ["access-blocked"]);
        await acts.checkAgain({ run, stop, act: "act-1" });
        const next = await setup.stopRun(run, [first]);
        const limits = await setup.limitsOf(run);
        const answer = await ask(acts, { run, stop, act: "act-2" });
        assert.deepEqual(await setup.stopsOf(run), [{ stop: next, causes: [first] }]);
        assert.deepEqual(await setup.limitsOf(run), limits);
        return answer;
      },
    },
    "not-applicable": {
      "a stop with another cause: nothing changes": async (setup: StopActsSetup) => {
        const acts = await setup.open();
        const causes = ["condition-without-value"] as const;
        const stop = await setup.stopRun(run, causes);
        const limits = await setup.limitsOf(run);
        const answer = await ask(acts, { run, stop, act: "act-1" });
        assert.deepEqual(await setup.stopsOf(run), [{ stop, causes }]);
        assert.deepEqual(await setup.limitsOf(run), limits);
        return answer;
      },
    },
    conflict: {
      "the same identity for another thing": async (setup: StopActsSetup) => {
        const acts = await setup.open();
        const stop = await setup.stopRun("r2", [first]);
        const on = { run, stop: await setup.stopRun(run, [first]), act: "act-1" };
        await ask(acts, on);
        const before = [await setup.stopsOf(run), await setup.stopsOf("r2")];
        assert.equal((await others[name](acts, on)).kind, "conflict");
        const answer = await ask(await setup.open(), { ...on, run: "r2", stop });
        assert.deepEqual([await setup.stopsOf(run), await setup.stopsOf("r2")], before);
        return answer;
      },
    },
    final: {
      "a run that concluded, and one that ended, also over a stop that was resolved and in a stop: nothing changes":
        async (setup: StopActsSetup) => {
          const answers: Answer[] = [];
          for (const [each, outcome] of [
            [run, "concluded"],
            ["r2", "ended"],
          ] as const) {
            const acts = await setup.open();
            const before = { run: each, act: `before-${each}` };
            const resolved = await setup.stopRun(each, ["access-blocked"]);
            await acts.checkAgain({ ...before, stop: resolved });
            const stop = await setup.stopRun(each, [first]);
            const known = [await setup.limitsOf(each), await setup.stopsOf(each)];
            const spent = await setup.finish(each, outcome);
            const final = { kind: "final", outcome, spent };
            for (const [index, late] of [stop, resolved, stop].entries()) {
              // The last one, with the Installation stopping.
              if (index === 2) await setup.stop();
              const answer = await ask(acts, { run: each, stop: late, act: `${each}-${index}` });
              assert.deepEqual<object>(answer, final);
              answers.push(answer);
            }
            const again = await acts.checkAgain({ ...before, stop: resolved });
            assert.deepEqual(again, { kind: "done", remaining: [] });
            assert.deepEqual([await setup.limitsOf(each), await setup.stopsOf(each)], known);
          }
          return answers[0]!;
        },
    },
    withheld: {
      "in a stop: nothing is recorded, and the same one is taken after the next start": async (
        setup: StopActsSetup,
      ) => {
        const acts = await setup.open();
        const stop = await setup.stopRun(run, [first]);
        const limits = await setup.limitsOf(run);
        await setup.stop();
        const answer = await ask(acts, { run, stop, act: "act-1" });
        assert.deepEqual(await setup.stopsOf(run), [{ stop, causes: [first] }]);
        assert.deepEqual(await setup.limitsOf(run), limits);
        isDone(await ask(await setup.open(), { run, stop, act: "act-1" }));
        return answer;
      },
    },
  };
}

const common = {
  grantAttempt: casesOf("grantAttempt", (acts, on) => acts.grantAttempt(on)),
  checkAgain: casesOf("checkAgain", (acts, on) => acts.checkAgain(on)),
  proceed: casesOf("proceed", (acts, on) => acts.proceed(on)),
  setLimit: casesOf("setLimit", (acts, on) =>
    acts.setLimit({ ...on, limit: "minutes", value: 120 }),
  ),
  restartQueue: casesOf("restartQueue", (acts, on) => acts.restartQueue(on)),
};

/** A stop of the Installation does not keep it from being taken. */
const { withheld: _, ...commonOfDiscard } = casesOf("continueFromSafePoint", (acts, on) =>
  acts.continueFromSafePoint(on),
);

const lacks = async (acts: StopActs, on: ActOn, lacking: Lacking) => {
  const answer = await acts.proceed(on);
  assert.deepEqual(answer, { kind: "no-balance", lacking });
  return answer;
};

export const stopActsContractTests = contractTests<StopActs, StopActsSetup>(
  "stop-acts",
  "provided",
  {
    grantAttempt: {
      ...common.grantAttempt,
      done: {
        ...common.grantAttempt.done,
        "one more, without more time or money; the other cause stays": async (setup) => {
          const acts = await setup.open();
          const stop = await setup.stopRun(run, ["attempts-exhausted", "queue-exhausted"]);
          const answer = await acts.grantAttempt({ run, stop, act: "act-1" });
          assert.deepEqual(answer, { kind: "done", remaining: ["queue-exhausted"] });
          const limits = { attempts: 4, minutes: 90, costMicroUsd: 12_500_000 };
          assert.deepEqual(await setup.limitsOf(run), limits);
          // Somebody else asked for the same thing.
          const other = await acts.grantAttempt({ run, stop, act: "act-2" });
          assert.equal(other.kind, "not-applicable");
          assert.deepEqual(await setup.limitsOf(run), limits);
          return answer;
        },
      },
    },
    checkAgain: {
      ...common.checkAgain,
      done: {
        ...common.checkAgain.done,
        "the work is at risk: also in a stop, and the cause stays until it is safe": async (
          setup,
        ) => {
          const acts = await setup.open();
          const causes = ["not-preserved"] as const;
          const stop = await setup.stopRun(run, causes);
          await setup.stop();
          const answer = await acts.checkAgain({ run, stop, act: "act-1" });
          assert.deepEqual(answer, { kind: "done", remaining: causes });
          assert.deepEqual(await setup.stopsOf(run), [{ stop, causes }]);
          await setup.save(run);
          assert.deepEqual(await setup.stopsOf(run), []);
          assert.deepEqual(await acts.checkAgain({ run, stop, act: "act-1" }), answer);
          return answer;
        },
      },
    },
    proceed: {
      ...common.proceed,
      "no-balance": {
        "one limit, and with more of it, another act": async (setup) => {
          await setup.spend(run, { minutes: 90, costMicroUsd: 1 });
          const stop = await setup.stopRun(run, ["time-exhausted"]);
          const on = { run, stop, act: "act-1" };
          await lacks(await setup.open(), on, ["occurrence-time"]);
          const acts = await setup.open();
          await acts.setLimit({ ...on, act: "act-2", limit: "minutes", value: 91 });
          const answer = await lacks(acts, on, ["occurrence-time"]);
          const other = await acts.proceed({ ...on, act: "act-3" });
          assert.deepEqual(other, { kind: "done", remaining: [] });
          return answer;
        },
        "two limits": async (setup) => {
          const acts = await setup.open();
          await setup.spend(run, { minutes: 95, costMicroUsd: 12_500_000 });
          const causes = ["time-exhausted", "cost-exhausted"] as const;
          const stop = await setup.stopRun(run, causes);
          const lacking = ["occurrence-time", "occurrence-cost"] as const;
          const answer = await lacks(acts, { run, stop, act: "act-1" }, lacking);
          assert.deepEqual(await setup.stopsOf(run), [{ stop, causes }]);
          return answer;
        },
        "the ones of the whole run": async (setup) => {
          const acts = await setup.open();
          await setup.spend(run, { minutes: 180, costMicroUsd: 20_000_000 });
          const stop = await setup.stopRun(run, ["reserve-exhausted"]);
          return await lacks(acts, { run, stop, act: "act-1" }, ["reserve-time", "reserve-cost"]);
        },
      },
    },
    setLimit: {
      ...common.setLimit,
      done: {
        ...common.setLimit.done,
        "each one, up, and down below what was spent": async (setup) => {
          const acts = await setup.open();
          await setup.spend(run, { minutes: 90, costMicroUsd: 1 });
          const stop = await setup.stopRun(run, ["time-exhausted"]);
          await acts.setLimit({ run, stop, act: "act-1", limit: "minutes", value: 120 });
          await acts.setLimit({ run, stop, act: "act-2", limit: "cost", value: 7 });
          const both = { attempts: 3, minutes: 120, costMicroUsd: 7 };
          assert.deepEqual(await setup.limitsOf(run), both);
          const less = { run, stop, act: "act-3", limit: "minutes", value: 1 } as const;
          const answer = await acts.setLimit(less);
          assert.deepEqual(answer, { kind: "done", remaining: ["time-exhausted"] });
          assert.deepEqual(await setup.limitsOf(run), { ...both, minutes: 1 });
          return answer;
        },
      },
      invalid: {
        "zero, a fraction and less than zero: nothing changes": async (setup) => {
          const acts = await setup.open();
          const stop = await setup.stopRun(run, ["time-exhausted"]);
          const before = await setup.limitsOf(run);
          for (const [index, value] of [0, 0.5, -1].entries())
            for (const limit of ["minutes", "cost"] as const) {
              const act = `act-${limit}-${index}`;
              const answer = await acts.setLimit({ run, stop, act, limit, value });
              assert(answer.kind === "invalid", `${value} ${limit}`);
              assert.isNotEmpty(answer.reason);
            }
          assert.deepEqual(await setup.limitsOf(run), before);
          return await acts.setLimit({ run, stop, act: "act-1", limit: "cost", value: 0 });
        },
      },
    },
    restartQueue: common.restartQueue,
    continueFromSafePoint: {
      ...commonOfDiscard,
      done: {
        ...commonOfDiscard.done,
        "also in a stop, and when nobody knows of an episode: the sandbox is left as it is": async (
          setup,
        ) => {
          const acts = await setup.open();
          const stop = await setup.stopWithoutEpisode(run);
          await setup.stop();
          const answer = await acts.continueFromSafePoint({ run, stop, act: "act-1" });
          assert.deepEqual(answer, { kind: "done", remaining: [] });
          assert.deepEqual(await setup.stopsOf(run), []);
          await setup.leave(run);
          return answer;
        },
      },
    },
  },
);

type StoppedRun = {
  limits: Money & { readonly attempts: number };
  reserve: Money;
  spent: Money;
  readonly stops: Map<string, readonly StopCode[]>;
};
/**
 * `runs`: what is known of each one, with its open stops. `stopRun`: opens a stop, and answers its identity. `save`: the work that was at risk is
 * safe. `spent`, `limits` and `reserve` say what is lacking.
 */
export type StopActsControls = {
  isStopping: boolean;
  readonly runs: Map<string, StoppedRun>;
  /** The runs that are over. */
  readonly finals: Map<string, Final>;
  stopRun: (run: string, causes: readonly StopCode[]) => string;
  save: (run: string) => void;
};

export function stopActsStandIn(): StopActs & StopActsControls {
  type Kept = { readonly asked: object; readonly answer: ActAnswer };
  const answers = new Map<string, Kept>();
  /** The run where each stop that is over was. */
  const resolved = new Map<string, string>();
  let stops = 0;

  function runOf(id: string): StoppedRun {
    const known = standIn.runs.get(id) ?? {
      limits: { attempts: 3, minutes: 90, costMicroUsd: 12_500_000 },
      reserve: { minutes: 180, costMicroUsd: 20_000_000 },
      spent: { minutes: 0, costMicroUsd: 0 },
      stops: new Map(),
    };
    standIn.runs.set(id, known);
    return known;
  }
  function resolve(id: string, stop: string, isResolved: (cause: StopCode) => boolean) {
    const known = runOf(id);
    const remaining = known.stops.get(stop)!.filter((cause) => !isResolved(cause));
    known.stops.set(stop, remaining);
    if (remaining.length === 0) {
      known.stops.delete(stop);
      resolved.set(stop, id);
    }
    return { kind: "done", remaining } as const;
  }

  const isFor = (name: Name) => (cause: StopCode) =>
    (applies[name].causes as readonly StopCode[]).includes(cause);
  const isAtRisk = (name: Name, causes: readonly StopCode[]) =>
    name === "checkAgain" && causes.includes("not-preserved");
  const isTakenInStop = (name: Name, causes: readonly StopCode[]) =>
    name === "continueFromSafePoint" || isAtRisk(name, causes);

  /** `decide`: only on an open stop with a cause for the act. */
  async function answer<Answer>(
    name: Name,
    { act, ...input }: ActOn,
    decide: (known: StoppedRun, causes: readonly StopCode[]) => Answer,
  ): Promise<Answer | ActAnswer | Withheld> {
    const { run: id, stop } = input;
    const asked = { name, ...input };
    const kept = answers.get(act);
    if (kept) return isDeepStrictEqual(kept.asked, asked) ? kept.answer : { kind: "conflict" };
    const causes = causesOf(id, stop);
    const final = standIn.finals.get(id);
    if (!final && standIn.isStopping && !isTakenInStop(name, causes)) return { kind: "withheld" };
    const given = final ?? take(name, causes, () => decide(runOf(id), causes));
    answers.set(act, { asked, answer: given as ActAnswer });
    return given;
  }
  /** None: it is over. */
  function causesOf(id: string, stop: string): readonly StopCode[] {
    const causes = standIn.runs.get(id)?.stops.get(stop);
    if (!causes && resolved.get(stop) !== id) throw new Error(`${id} never had the stop ${stop}`);
    return causes ?? [];
  }
  function take<Answer>(name: Name, causes: readonly StopCode[], decide: () => Answer) {
    if (causes.length === 0) return { kind: "already-resolved" } as const;
    return causes.some(isFor(name)) || isAtRisk(name, causes)
      ? decide()
      : ({ kind: "not-applicable" } as const);
  }
  /** Takes out the causes that the act is for. */
  const resolving = (name: Name, request: ActOn) => resolve(request.run, request.stop, isFor(name));

  const standIn: StopActs & StopActsControls = {
    isStopping: false,
    runs: new Map(),
    finals: new Map(),
    stopRun(id, causes) {
      const stop = `p${++stops}`;
      runOf(id).stops.set(stop, causes);
      return stop;
    },
    save(id) {
      for (const stop of runOf(id).stops.keys())
        resolve(id, stop, (cause) => cause === "not-preserved");
    },
    grantAttempt: (request) =>
      answer("grantAttempt", request, (known) => {
        known.limits = { ...known.limits, attempts: known.limits.attempts + 1 };
        return resolving("grantAttempt", request);
      }),
    checkAgain: (request) => answer("checkAgain", request, () => resolving("checkAgain", request)),
    proceed: (request) =>
      answer("proceed", request, ({ limits, reserve, spent }, causes) => {
        const isOfRun = causes.includes("reserve-exhausted");
        const all = [
          ["occurrence-time", !isOfRun && spent.minutes >= limits.minutes],
          ["occurrence-cost", !isOfRun && spent.costMicroUsd >= limits.costMicroUsd],
          ["reserve-time", spent.minutes >= reserve.minutes],
          ["reserve-cost", spent.costMicroUsd >= reserve.costMicroUsd],
        ] as const;
        const lacking = all.flatMap(([limit, isOver]) => (isOver ? [limit] : []));
        return lacking.length > 0
          ? ({ kind: "no-balance", lacking } as const)
          : resolving("proceed", request);
      }),
    setLimit: (request) =>
      answer("setLimit", request, (known, remaining) => {
        const { limit, value } = request;
        if (!Number.isSafeInteger(value) || value <= 0)
          return {
            kind: "invalid",
            reason: "o valor não é um número inteiro acima de zero",
          } as const;
        const changed = limit === "minutes" ? { minutes: value } : { costMicroUsd: value };
        known.limits = { ...known.limits, ...changed };
        return { kind: "done", remaining } as const;
      }),
    restartQueue: (request) =>
      answer("restartQueue", request, () => resolving("restartQueue", request)),
    continueFromSafePoint: (request) =>
      answer("continueFromSafePoint", request, () =>
        resolving("continueFromSafePoint", request),
      ) as Promise<ActAnswer>,
  };
  return standIn;
}
