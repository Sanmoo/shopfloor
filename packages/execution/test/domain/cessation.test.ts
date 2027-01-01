import { describe, expect, test } from "vitest";
import type { EndCause } from "../../src/api/types.ts";
import {
  abandonCommands,
  endInvocation,
  failAttempt,
  isSandboxFree,
  noteSituation,
  type OfferedQueue,
  proveCommands,
  proveGone,
  requireEnd,
  requireEndOf,
  spendMessages,
  spendTime,
  spendTimeUntil,
  spendUnseenTime,
} from "../../src/domain/cessation.ts";
import {
  type FailureCategory,
  type Invocation,
  isCeasing,
  type RequiredEnd,
} from "../../src/domain/invocation.ts";
import type { Judgement, Occurrence, Run } from "../../src/domain/run.ts";
import { delegation, invocation, occurrence, profile, sandbox, working } from "../invocation.ts";
import { started } from "../started.ts";

const at = "2026-12-30T10:05:00.000Z";
const now = "2026-12-30T10:06:00.000Z";
const moment = { now, newId: () => "s1" };
const left = { sessions: [], messages: [], calls: [], queue: null };

const runWith = (
  change: Partial<Occurrence> = {},
  invocations: readonly Invocation[] = [],
): Run => ({
  ...working(started),
  occurrences: [occurrence(change)],
  invocations,
});
const gone = (end: RequiredEnd) => invocation({ end, goneAt: at });
const ended = (level: Run["level"]["level"]): Partial<Run> => ({ level: { version: 1, level } });

const exhausted = (code: string, text: string) => ({
  code: "attempts-exhausted",
  fact: { code, text },
  acts: ["grantAttempt"],
  attempts: { used: 3, limit: 3 },
  spent: null,
  limits: null,
  profiles: [],
  details: null,
});
const spent = { seconds: 90, costMicroUsd: 7, unknownMessages: 1 };
const reached = (code: string, text: string, isOfRun = false) => ({
  code,
  fact: { code, text },
  acts: isOfRun ? ["proceed"] : ["setLimit", "proceed"],
  attempts: null,
  spent,
  limits: isOfRun
    ? { minutes: 180, costMicroUsd: 20_000_000 }
    : { minutes: 90, costMicroUsd: 12_500_000 },
  profiles: [],
  details: null,
});
const time = reached("time-exhausted", "O tempo da atividade acabou.");
const cost = reached("cost-exhausted", "O custo da atividade chegou ao limite.");
const reserve = reached("reserve-exhausted", "O limite total desta execução acabou.", true);

const wrong = {
  code: "wrong-result",
  text: "O resultado veio fora do formato que o processo pede.",
};
const refused = (code: string) => ({
  ...exhausted("", ""),
  code,
  fact: wrong,
  attempts: { used: 3, limit: 3 },
});
const risk = {
  episode: "e1",
  cause: { code: "sandbox-silent", text: "o ambiente não responde" },
  safePoint: null,
  atRisk: [],
  dataMissing: true,
};
const atRisk = {
  ...exhausted("", ""),
  code: "not-preserved",
  fact: risk.cause,
  acts: ["checkAgain", "continueFromSafePoint"],
  attempts: null,
  details: { kind: "risk", risk },
};

/** In the last attempt: whether it goes on, and what stops. `position` null: the whole run. */
const causes: Record<
  Exclude<EndCause, "provider-failed">,
  { isOpen: boolean; position: string | null; cause: object | null }
> = {
  delivered: { isOpen: true, position: null, cause: null },
  "output-rejected": { isOpen: false, position: "0", cause: refused("output-invalid") },
  "integrity-lost": { isOpen: false, position: "0", cause: refused("failed") },
  "not-preserved": { isOpen: true, position: "0", cause: atRisk },
  level: { isOpen: true, position: null, cause: null },
  installation: { isOpen: true, position: null, cause: null },
  "controller-gone": { isOpen: true, position: null, cause: null },
  "internal-failure": { isOpen: true, position: null, cause: null },
  "sandbox-silent": { isOpen: true, position: null, cause: null },
  "delegate-quota": { isOpen: true, position: null, cause: null },
  "sandbox-lost": {
    isOpen: false,
    position: "0",
    cause: exhausted("sandbox-vanished", "O ambiente sumiu."),
  },
  "agent-ended": {
    isOpen: false,
    position: "0",
    cause: exhausted("agent-ended", "O agente parou sem entregar o resultado."),
  },
  "not-started": {
    isOpen: false,
    position: "0",
    cause: exhausted("agent-not-started", "O agente não chegou a começar."),
  },
  "occurrence-time": { isOpen: true, position: "0", cause: time },
  "occurrence-cost": { isOpen: true, position: "0", cause: cost },
  "reserve-time": { isOpen: true, position: null, cause: reserve },
  "reserve-cost": { isOpen: true, position: null, cause: reserve },
};

describe.each(Object.entries(causes))(
  "the end by `%s`",
  (cause, { isOpen, position, cause: stopped }) => {
    const lacking = { agent: "reviewer", queue: "q2", models: [profile] };
    const more = { failsAttempt: true, ...lacking, fact: wrong, risk };
    // It is not a failure: the place in its own queue stays too.
    const waiting =
      cause === "delegate-quota" ? ({ kind: "quota", since: now, ...lacking } as const) : null;
    const end = { at, cause, ...more } as RequiredEnd;
    const finish = (change: Partial<Occurrence>, run: Partial<Run> = {}) =>
      endInvocation({ ...runWith({ spent, ...change }, [gone(end)]), ...run }, "i1", left, moment);

    test("in the last attempt", () => {
      const { occurrences, stops, invocations } = finish({ attempt: 3 });
      expect(invocations).toEqual([{ ...gone(end), endedAt: now }]);
      expect(occurrences).toEqual([
        occurrence({ spent, attempt: 3, isAttemptOpen: isOpen, waiting }),
      ]);
      const step = position && "build";
      expect(stops).toEqual(
        stopped ? [{ stop: "s1", openedAt: now, position, step, causes: [stopped] }] : [],
      );
    });

    test("with an attempt left: a failure begins it, without a stop, unless it would only repeat", () => {
      const { occurrences, stops } = finish({ attempt: 2 });
      expect(occurrences[0]).toMatchObject({ attempt: 2, isAttemptOpen: isOpen });
      const isForGood = cause === "output-rejected" || cause === "integrity-lost";
      expect(stops).toHaveLength(stopped && (isOpen || isForGood) ? 1 : 0);
    });

    test("with the end of the run asked for, no stop", () => {
      const { occurrences, stops } = finish({ attempt: 3 }, ended("ended"));
      expect(occurrences[0]).toMatchObject({ isAttemptOpen: isOpen });
      expect(stops).toEqual([]);
    });

    test.each(["interrupted", "suspended"] as const)("at the level `%s`, the same stop", (level) =>
      expect(finish({ attempt: 3 }, ended(level)).stops).toHaveLength(stopped ? 1 : 0),
    );
  },
);

describe("the end by `provider-failed`", () => {
  const model = "claude-opus-5-5";
  const reasons = {
    credits: "o provider pediu saldo extra, que a assinatura não cobre",
    transient: "sobrecarregado ou sem resposta",
    unknown: "falhou por um motivo que a Factory não reconhece: confira o login e o nome do modelo",
  };
  const tried = (code: keyof typeof reasons) => ({ model, reason: { code, text: reasons[code] } });
  const finish = (
    category: FailureCategory,
    now: OfferedQueue | null,
    change: Partial<Occurrence> = {},
    run: Partial<Run> = {},
  ) => {
    const end = { at, cause: "provider-failed", agent: "builder", category } as const;
    const { occurrences, stops } = endInvocation(
      { ...runWith(change, [gone(end)]), ...run },
      "i1",
      { ...left, queue: now },
      moment,
    );
    const { isAttemptOpen, queue } = occurrences[0]!;
    return { isAttemptOpen, queue, stops };
  };
  const same = (length: number) => ({ id: "q1", length });
  const queueStop = (profiles: readonly unknown[]) => ({
    code: "queue-exhausted",
    fact: { code: "no-model-answered", text: "Nenhum modelo da fila respondeu." },
    acts: ["restartQueue"],
    attempts: null,
    spent: null,
    limits: null,
    profiles,
    details: null,
  });

  describe.each(["credits", "transient", "unknown"] as const)("%s", (category) => {
    test("the attempt fails, and the next profile takes the place", () =>
      expect(finish(category, same(2))).toEqual({
        isAttemptOpen: false,
        queue: { id: "q1", index: 1, tried: [tried(category)], withoutQuota: [] },
        stops: [],
      }));
    test("without another profile: the stop, with every one that was tried", () => {
      const queue = { id: "q1", index: 1, tried: [tried("credits")], withoutQuota: [] };
      const all = [tried("credits"), tried(category)];
      const { stops, ...occurrence } = finish(category, same(2), { queue });
      expect(occurrence).toEqual({ isAttemptOpen: false, queue: { ...queue, tried: all } });
      expect(stops).toEqual([
        { stop: "s1", openedAt: now, position: "0", step: "build", causes: [queueStop(all)] },
      ]);
    });
    test("another profile only had no quota: it waits for that one, and then begins from the first, in place of the stop", () => {
      const withoutQuota = [{ provider: "p", credential: "c", model: "m" }];
      const queue = { id: "q1", index: 1, tried: [], withoutQuota };
      const end = { at, cause: "provider-failed", agent: "builder", category } as const;
      const run = { ...left, queue: same(2) };
      const { occurrences, stops } = endInvocation(
        runWith({ queue }, [gone(end)]),
        "i1",
        run,
        moment,
      );
      expect(stops).toEqual([]);
      const wait = { since: now, agent: "builder", queue: "q1", models: withoutQuota } as const;
      expect(occurrences).toEqual([
        occurrence({ isAttemptOpen: false, queue: null, waiting: { kind: "quota", ...wait } }),
      ]);
    });
    test("in the last attempt too: one stop, with the two causes", () =>
      expect(finish(category, same(1), { attempt: 3 }).stops).toMatchObject([
        {
          causes: [exhausted("provider-failed", "O modelo falhou."), queueStop([tried(category)])],
        },
      ]));
    test("with another queue, or without one: from its first profile, without a stop", () => {
      const again = { isAttemptOpen: false, queue: null, stops: [] };
      expect(finish(category, { id: "q2", length: 1 })).toEqual(again);
      expect(finish(category, null)).toEqual(again);
    });
    test("with the end of the run asked for, no stop", () =>
      expect(finish(category, same(1), {}, ended("ended")).stops).toEqual([]));
  });

  const queue = { id: "q1", index: 0, tried: [], withoutQuota: [] };
  test.each([same(1), { id: "q2", length: 1 }])("quota: the attempt goes on (%o)", (now) =>
    expect(finish("quota", now, { attempt: 3 })).toEqual({
      isAttemptOpen: true,
      queue,
      stops: [],
    }),
  );
  test.each([same(2), { id: "q2", length: 1 }])(
    "request: no other profile is tried, and the attempt fails for good (%o)",
    (now) => {
      const { stops, ...occurrence } = finish("request", now, { attempt: 1 });
      expect(occurrence).toEqual({ isAttemptOpen: false, queue });
      expect(stops).toMatchObject([
        {
          position: "0",
          causes: [
            {
              code: "failed",
              fact: { code: "request-refused", text: "O pedido ao modelo foi recusado." },
              acts: ["grantAttempt"],
              attempts: { used: 1, limit: 3 },
            },
          ],
        },
      ]);
      expect(finish("request", now, {}, ended("ended"))).toMatchObject({
        isAttemptOpen: false,
        stops: [],
      });
    },
  );
});

test("the Factory gave up starting it: the attempt goes on", () => {
  const end = { at, cause: "not-started", failsAttempt: false } as const;
  const run = runWith({ attempt: 3 }, [gone(end)]);
  expect(endInvocation(run, "i1", left, moment)).toMatchObject({
    occurrences: [{ isAttemptOpen: true }],
    stops: [],
  });
});

describe("who asks first", () => {
  const level: RequiredEnd = { at, cause: "level" };
  const lost: RequiredEnd = { at: now, cause: "sandbox-lost" };
  test("the second one changes neither the cause nor the instant", () => {
    const run = requireEnd(runWith({}, [invocation()]), level, () => true);
    expect(run.invocations[0]!.end).toEqual(level);
    expect(requireEnd(run, lost, () => true)).toEqual(run);
    expect(requireEndOf(run, "i1", lost)).toEqual(run);
  });
  test("only the ones that are meant, and the others still can", () => {
    const run = runWith({}, [invocation(), invocation({ id: "i2", sandbox: "sb2" })]);
    const some = requireEnd(run, lost, ({ sandbox: resource }) => resource === "sb2");
    expect(some.invocations.map(({ end }) => end)).toEqual([null, lost]);
    const both = requireEndOf(some, "i1", level);
    expect(both.invocations.map(({ end }) => end)).toEqual([level, lost]);
  });
  test("after the clock went back, what counts from the instant begins again", () => {
    const run = runWith({}, [invocation({ end: lost })]);
    const back = requireEndOf(run, "i1", level);
    expect(back.invocations[0]!.end).toEqual({ ...lost, at });
  });
});

describe("an invocation ends once, and only when proved", () => {
  const messages = [{ costMicroUsd: 5 }];
  test.each<[string, Partial<Invocation>]>([
    ["nobody asked", { goneAt: at }],
    ["the process may run", { end: { at, cause: "level" } }],
    ["it had ended", { end: { at, cause: "agent-ended" }, goneAt: at, endedAt: at }],
  ])("not when %s", (_name, change) => {
    const run = runWith({}, [invocation(change)]);
    expect(endInvocation(run, "i1", { ...left, messages }, moment)).toBe(run);
  });
  test("nor one that is not there", () => {
    const run = runWith();
    expect(endInvocation(run, "i1", left, moment)).toBe(run);
  });
});

test("what it left: the conversations, the calls and the cost of what nobody had counted", () => {
  const ended = { to: now, outcome: "failed", profile: null } as const;
  const delegations = [delegation(), delegation({ id: "d2", ...ended })];
  const [turn] = invocation().turns;
  const to = "2026-12-30T10:04:00.000Z";
  const left = { turns: [{ ...turn!, to }], delegations };
  const run = runWith({ spent }, [{ ...gone({ at, cause: "level" }), ...left }]);
  const after = endInvocation(
    run,
    "i1",
    {
      sessions: [
        { delegation: "d1", session: "b", digest: "bb" },
        { delegation: null, session: "a", digest: "aa" },
      ],
      messages: [{ costMicroUsd: 10 }, { costMicroUsd: null }],
      calls: [{ tool: "bash" }, { tool: "read" }, { tool: "bash" }],
      queue: null,
    },
    moment,
  );
  expect(after.invocations[0]).toMatchObject({
    session: "a",
    delegations: [
      // Nobody ended it: it stopped with the turn, and not when the process was found gone.
      delegation({ to, outcome: "interrupted", session: { session: "b", digest: "bb" } }),
      delegation({ id: "d2", ...ended }),
    ],
    calls: [
      { tool: "bash", count: 2 },
      { tool: "read", count: 1 },
    ],
  });
  expect(after.occurrences[0]).toMatchObject({
    session: { session: "a", digest: "aa" },
    spent: { seconds: 90, costMicroUsd: 17, unknownMessages: 2 },
  });
});

test("one that left no conversation keeps the one before it", () => {
  const session = { session: "a", digest: "aa" };
  const run = runWith({ session }, [gone({ at, cause: "level" })]);
  expect(endInvocation(run, "i1", left, moment).occurrences[0]).toMatchObject({ session });
});

test("only its own occurrence and its open turn change", () => {
  const other = occurrence({ position: "1/otherwise/0" });
  const closed = { from: at, to: at, markedAt: at };
  const open = { from: now, to: null, markedAt: now };
  const run = {
    ...runWith({}, [invocation({ turns: [closed, open] })]),
    occurrences: [other, occurrence()],
  };
  const spentThere = spendTime(run, "i1", { seconds: 5, at: now, isOver: true });
  expect(spentThere.occurrences).toEqual([
    other,
    occurrence({ spent: { seconds: 5, costMicroUsd: 0, unknownMessages: 0 } }),
  ]);
  expect(spentThere.invocations[0]!.turns).toEqual([closed, { ...open, to: now }]);
});

describe("the time of a turn", () => {
  const start = "2026-12-30T10:00:00.000Z";
  const run = runWith({}, [invocation()]);
  const read = ({ occurrences, invocations }: Run) => ({
    seconds: occurrences[0]!.spent.seconds,
    ...invocations[0]!.turns[0],
  });
  test("a mark, and the end", () => {
    const marked = spendTime(run, "i1", { seconds: 60, at, isOver: false });
    expect(read(marked)).toEqual({ seconds: 60, from: start, to: null, markedAt: at });
    const over = spendTime(marked, "i1", { seconds: 10.2, at: now, isOver: true });
    expect(read(over)).toEqual({ seconds: 70.2, from: start, to: now, markedAt: now });
    // The turn is over: nothing more counts, whoever asks.
    expect(spendTime(over, "i1", { seconds: 60, at: now, isOver: true })).toBe(over);
    expect(spendTimeUntil(over, "i1", now, true)).toBe(over);
    expect(spendUnseenTime(over, "i1", now)).toBe(over);
  });
  test.for([
    ["2026-12-30T10:05:00.000Z", 0, "2026-12-30T10:05:00.000Z"],
    ["2026-12-30T10:05:09.500Z", 9.5, "2026-12-30T10:05:09.500Z"],
    ["2026-12-30T10:05:59.999Z", 59.999, "2026-12-30T10:05:59.999Z"],
    ["2026-12-30T12:00:00.000Z", 60, "2026-12-30T10:06:00.000Z"],
  ] as const)(
    "cut by a fall, and found gone at %s: %d s after the last mark",
    ([seen, more, to]) => {
      const marked = spendTime(run, "i1", { seconds: 300, at, isOver: false });
      const cut = spendUnseenTime(marked, "i1", seen);
      expect(read(cut)).toEqual({ seconds: 300 + more, from: start, to, markedAt: to });
    },
  );
  test("found alive: until it was seen, and a clock that went back takes nothing", () => {
    expect(read(spendTimeUntil(run, "i1", at, false))).toMatchObject({ seconds: 300, to: null });
    const before = "2026-12-30T09:00:00.000Z";
    expect(read(spendTimeUntil(run, "i1", before, true))).toMatchObject({ seconds: 0, to: before });
  });
  test("of an invocation that is not there, nothing", () =>
    expect(spendTime(run, "i9", { seconds: 60, at, isOver: false })).toBe(run));
});

test("the instant of the proof is the first one", () => {
  const run = proveGone(runWith({}, [invocation()]), "i1", at);
  expect(run.invocations[0]!.goneAt).toBe(at);
  expect(proveGone(run, "i1", now)).toEqual(run);
});

describe("the sandbox of the run", () => {
  const end = { at, cause: "level" } as const;
  const served = runWith({}, [invocation({ end })]);
  const idle = runWith({}, [invocation({ end, goneAt: at, endedAt: at })]);

  test("silent, and then alive", () => {
    const silent = noteSituation(served, "sb1", "verifying", moment);
    expect(silent.sandbox).toEqual(sandbox({ isSilent: true }));
    expect(silent.occurrences).toEqual(served.occurrences);
    expect(noteSituation(silent, "sb1", "alive", moment).sandbox).toEqual(sandbox());
  });
  test("a refusal stays, whatever comes later", () => {
    const refused = { ...served, sandbox: sandbox({ hasRefused: true }) };
    const silent = noteSituation(refused, "sb1", "verifying", moment);
    expect(silent.sandbox).toEqual(sandbox({ hasRefused: true, isSilent: true }));
  });
  test("lost: the attempt fails, with the one that serves it only at its end", () => {
    const lost = noteSituation(served, "sb1", "ceased", moment);
    expect(lost.sandbox).toEqual(sandbox({ isLost: true }));
    expect(lost.occurrences[0]).toMatchObject({ isAttemptOpen: true });
    const over = endInvocation(proveGone(lost, "i1", at), "i1", left, moment);
    expect(over.occurrences[0]).toMatchObject({ isAttemptOpen: false });

    expect(noteSituation(idle, "sb1", "ceased", moment).occurrences[0]).toMatchObject({
      isAttemptOpen: false,
    });
  });
  test("the end by its loss fails the attempt once", () => {
    const end = { at, cause: "sandbox-lost" } as const;
    const run = { ...runWith({ attempt: 3 }, [gone(end)]), sandbox: sandbox({ isLost: true }) };
    expect(endInvocation(run, "i1", left, moment).stops).toMatchObject([
      { causes: [{ code: "attempts-exhausted" }] },
    ]);
  });
  test("a proved loss is not taken back, and does not reach the attempt after it", () => {
    const lost = noteSituation(idle, "sb1", "ceased", moment);
    const next = { ...lost, occurrences: [occurrence({ attempt: 3 })] };
    expect(noteSituation(next, "sb1", "alive", moment)).toBe(next);
    expect(noteSituation(next, "sb1", "ceased", moment)).toBe(next);
  });
  test("what no agent does goes on without it", () => {
    const limits = { attempts: 3, minutes: null, costMicroUsd: null };
    const publishing = runWith({ limits });
    expect(noteSituation(publishing, "sb1", "ceased", moment).occurrences[0]).toMatchObject({
      isAttemptOpen: true,
    });
  });
  test("another one, or none, says nothing of it", () => {
    expect(noteSituation(served, "sb2", "ceased", moment)).toBe(served);
    const none = { ...served, sandbox: null };
    expect(noteSituation(none, "sb1", "ceased", moment)).toBe(none);
  });
  test("a second cause goes to the same stop, and the same one is not there twice", () => {
    const limit = { at, cause: "occurrence-time" } as const;
    const run = runWith({ attempt: 3, spent }, [gone(limit)]);
    const lost = noteSituation(run, "sb1", "ceased", moment);
    const { stops } = endInvocation(lost, "i1", left, { ...moment, newId: () => "s2" });
    const vanished = exhausted("sandbox-vanished", "O ambiente sumiu.");
    expect(stops).toEqual([
      { stop: "s2", openedAt: now, position: "0", step: "build", causes: [time, vanished] },
    ]);
    const again = { ...lost, stops, occurrences: [occurrence({ attempt: 3 })] };
    const fact = { code: "agent-ended", text: "x" };
    const [stop] = failAttempt(again, "0", fact, moment).stops;
    expect(stop!.causes).toEqual([time, { ...vanished, fact }]);
  });
  test("the reserve stops the run, beside the stop of an occurrence", () => {
    const before = failAttempt(runWith({ attempt: 3 }), "0", { code: "x", text: "x" }, moment);
    const run = { ...before, invocations: [gone({ at, cause: "reserve-time" })] };
    const { stops } = endInvocation(run, "i1", left, moment);
    expect(stops.map(({ position }) => position)).toEqual(["0", null]);
    // A second cause of one of them leaves the other as it was.
    const twice = { ...run, stops, invocations: [gone({ at, cause: "occurrence-cost" })] };
    expect(endInvocation(twice, "i1", left, moment).stops).toMatchObject([
      { causes: [{ code: "attempts-exhausted" }, { code: "cost-exhausted" }] },
      { causes: [{ code: "reserve-exhausted" }] },
    ]);
  });
});

describe("what the end of an attempt makes of its delivery", () => {
  const fact = { code: "x", text: "x" };
  const after = (judgement: Judgement | null) => {
    const delivery = { number: 1, output: "Done.", judgement };
    return failAttempt(runWith({ delivery }), "0", fact, moment).occurrences[0]!;
  };
  test.each<[string, Judgement | null]>([
    ["nobody judged it", null],
    ["it was not preserved", { kind: "not-preserved" }],
  ])("%s: it does not count any more", (_name, judgement) =>
    expect(after(judgement)).toMatchObject({
      isAttemptOpen: false,
      delivery: { number: 1, judgement: { kind: "discarded" } },
    }),
  );
  test("it came back: the next attempt still has to know why", () => {
    const judgement = { kind: "returned", text: "Fix it." } as const;
    expect(after(judgement)).toMatchObject({ isAttemptOpen: false, delivery: { judgement } });
  });
  test("it was approved: the attempt waits for its result, also with the sandbox lost", () => {
    const judgement = { kind: "approved", version: null, change: null } as const;
    expect(after(judgement)).toMatchObject({ isAttemptOpen: true, delivery: { judgement } });
    const delivery = { number: 1, output: "Done.", judgement };
    const run = runWith({ delivery }, [gone({ at, cause: "delivered" })]);
    const lost = noteSituation(run, "sb1", "ceased", moment);
    expect(endInvocation(lost, "i1", left, moment)).toMatchObject({
      occurrences: [{ isAttemptOpen: true, delivery }],
      stops: [],
    });
  });
});

describe("an agent may work in the sandbox", () => {
  const over = invocation({ endedAt: at, commands: "stopped" });
  const free = runWith({}, [over]);
  test("when nothing is against it", () => expect(isSandboxFree(free)).toBe(true));
  test("also with something left in another one", () =>
    expect(
      isSandboxFree(runWith({}, [invocation({ sandbox: "sb0", commands: "abandoned" })])),
    ).toBe(true));
  test.each<[string, Partial<Run>]>([
    ["there is none", { sandbox: null }],
    ["it is not ready", { sandbox: sandbox({ resource: null }) }],
    ["it is lost", { sandbox: sandbox({ isLost: true }) }],
    ["it refused", { sandbox: sandbox({ hasRefused: true }) }],
    ["it is silent", { sandbox: sandbox({ isSilent: true }) }],
    ["an invocation did not end", { invocations: [{ ...over, endedAt: null }] }],
    ["a command may run", { invocations: [{ ...over, commands: "unproven" }] }],
    ["a command was abandoned", { invocations: [{ ...over, commands: "abandoned" }] }],
  ])("not when %s", (_name, change) => expect(isSandboxFree({ ...free, ...change })).toBe(false));
});

test("the commands: proved, or abandoned 10 minutes after the end was asked for", () => {
  const run = runWith({}, [invocation({ end: { at, cause: "level" }, endedAt: at })]);
  const [before] = run.invocations;
  expect(isCeasing(before!)).toBe(true);
  expect(abandonCommands(run, "i1", "2026-12-30T10:14:59.999Z")).toEqual(run);
  for (const [after, commands] of [
    [abandonCommands(run, "i1", "2026-12-30T10:15:00.000Z"), "abandoned"],
    [proveCommands(run, "i1"), "stopped"],
  ] as const) {
    expect(after.invocations[0]!.commands).toBe(commands);
    expect(isCeasing(after.invocations[0]!)).toBe(false);
  }
});

test("a message that nobody can price is counted apart, and never as zero", () => {
  const run = spendMessages(runWith(), "0", [{ costMicroUsd: null }, { costMicroUsd: 3 }]);
  expect(run.occurrences[0]!.spent).toEqual({ seconds: 0, costMicroUsd: 3, unknownMessages: 1 });
});
