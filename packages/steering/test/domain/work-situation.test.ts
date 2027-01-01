import { expect, test } from "vitest";
import type { Owed } from "../../src/domain/work/debts.ts";
import { mergeSeen } from "../../src/domain/work/outcome.ts";
import {
  balanceShown,
  brokenStep,
  type Line,
  outcomeShown,
  queueOf,
  stepOf,
  stepOfStart,
  stepsShown,
  unreadReview,
} from "../../src/domain/work/situation.ts";
import { shownAs } from "../../src/domain/work/status.ts";
import { type FailedStep, owing, runAsked, type Work } from "../../src/domain/work/work.ts";
import { asked, finished, newWork } from "../runs.ts";

const now = "2026-12-26T10:00:00.000Z";
const at = (time: string) => `2026-12-26T${time}:00.000Z`;
const work = newWork("github:1:41");
const running = runAsked(work, asked("r1"));
const failed = (change: Partial<FailedStep>): Work => ({
  ...work,
  failed: {
    step: "register-unit",
    failures: 3,
    since: at("09:00"),
    retryAt: at("10:04"),
    code: null,
    reason: null,
    ...change,
  },
});

test("each limit keeps what is left of it, and a smaller one than what was spent leaves nothing", () => {
  const spent = finished(running);
  expect(balanceShown(spent)).toEqual({ minutes: 150, costMicroUsd: 26_800_000 });
  const limits = { minutes: 60, costMicroUsd: 1_000_000 };
  expect(balanceShown({ ...spent, limits })).toEqual({ minutes: 0, costMicroUsd: 0 });
});

test("a delivery is one before the Work ends", () => {
  const merged = mergeSeen(running, { pullRequest: 7, branch: null }, now);
  expect(merged.status).toBe("ending");
  expect(outcomeShown(shownAs(merged, [], now))).toEqual({
    kind: "delivered",
    cause: { code: "integrated", text: "o PR #7 foi integrado em `main`" },
    at: now,
  });
});

test.each<[string, Partial<FailedStep>, code: string, text: string]>([
  ["nobody answered", {}, "inconclusive", "registrar o Trabalho não teve resposta"],
  ["no", { code: "invalid" }, "refused", "registrar o Trabalho foi recusado: invalid"],
  [
    "the pull requests could not be read",
    { step: "integration", code: "inconclusive" },
    "inconclusive",
    "ler o PR não teve resposta",
  ],
  [
    "nobody knows where it was merged",
    { step: "integration", code: "undetermined" },
    "undetermined",
    "ler o PR ainda não disse em que branch ele foi integrado",
  ],
  [
    "the reading broke",
    { step: "integration", reason: "Error: one" },
    "internal-failure",
    "um defeito da Factory impede ler o PR",
  ],
])("why a step fails: %s", (_why, change, code, text) => {
  const [step] = stepsShown(failed(change), now);
  expect(step).toEqual({
    step: change.step ?? "register-unit",
    failures: 3,
    since: at("09:00"),
    nextAt: at("10:04"),
    fact: { code, text },
  });
});

test("one that is being canceled does not try again what took it to a run", () => {
  const ending = { status: "ending" } as const;
  expect(stepsShown({ ...failed({}), ...ending }, now)).toEqual([]);
  expect(stepsShown({ ...failed({ step: "integration" }), ...ending }, now)).toHaveLength(1);
  const start = { run: "r1", allocation: "a", request: null, isRefused: false };
  expect(stepsShown({ ...failed({ step: "start-run" }), ...ending, start }, now)).toHaveLength(1);
});

const line: Line = {
  position: 1,
  first: "acme/a#40 w1",
  notices: [],
  ticket: "acme/a#41",
  isStopping: false,
  isBlind: false,
  broken: undefined,
  now,
};
test("a damaged record in another module is asked for again in a minute, and until then the Work waits for it", () => {
  const unread = { ...work, unreadSince: at("09:30") };
  expect(stepsShown(unread, now)).toEqual([
    {
      step: "read-change",
      failures: 31,
      since: at("09:30"),
      nextAt: at("10:01"),
      fact: {
        code: "refused",
        text: "ler a Mudança não deu: outro módulo não consegue ler o registro deste Trabalho",
      },
    },
  ]);
  expect(queueOf(unread, { ...line, position: null })).toEqual({
    position: null,
    waitsFor: {
      code: "step-failed",
      text: "ler a Mudança falhou; nova tentativa em 2026-12-26 10:01 UTC",
    },
  });
});

const ofAllocation = { to: "resources", kind: "end-allocation", allocation: "a" } as const;
const slot = { id: "s", refusal: "no-slot" };
test.each<[first: string, Work, Partial<Line>, code: string | undefined]>([
  [
    "an allocation that Resources still ends",
    { ...work, slot: { ...slot, refusal: "owner-ending" } },
    {},
    "previous-ending",
  ],
  ["a step whose time has come does not hold it", failed({ retryAt: now }), {}, undefined],
  [
    "a pull request that is not read does not hold it",
    failed({ step: "integration" }),
    {},
    undefined,
  ],
  [
    "a stop that Resources knew first",
    { ...work, slot: { ...slot, refusal: "withheld" } },
    {},
    "operating-condition",
  ],
  [
    "a start, before who is ahead",
    { ...work, slot },
    { isBlind: true, position: 2 },
    "tickets-unread",
  ],
  ["who is ahead, before the slots", { ...work, slot }, { position: 2 }, "behind"],
  [
    "a stop, before a start",
    { ...work, slot },
    { isStopping: true, isBlind: true },
    "operating-condition",
  ],
  ["what still ends, before a step", owing(failed({}), ofAllocation), {}, "previous-ending"],
  [
    "a notice without a command does not hold it",
    { ...work, slot },
    { notices: [{ number: null, code: "one" }] },
    "slot",
  ],
])("why a run did not begin: %s", (_why, waiting, around, code) => {
  expect(queueOf(waiting, { ...line, ...around })?.waitsFor?.code).toBe(code);
});

test("only a Work with a run to begin, or that needs an environment, is in the queue", () => {
  expect(queueOf(running, line)).toBeNull();
  const runs = running.runs.map((run) => ({ ...run, allocation: null, need: "n1" }));
  expect(queueOf({ ...running, runs }, line)).toEqual({ position: 1, waitsFor: null });
});

test("what stops is the run of before, and not the one whose new environment is still to get there", () => {
  const runs = running.runs.map((run) => ({ ...run, allocation: "a1", need: "n2" }));
  const ending = { ...running, runs };
  expect(queueOf(ending, line)?.waitsFor?.text).toBe("a execução anterior ainda está parando");
  const offer = { run: "r1", need: "n2", allocation: "a1" };
  const offered = owing(ending, { to: "execution", kind: "environment", ...offer });
  expect(queueOf(offered, { ...line, position: null })).toBeNull();
  const stopping = queueOf(offered, { ...line, position: null, isStopping: true });
  expect(stopping?.waitsFor?.code).toBe("operating-condition");
});

test("one that has its slot is not in the queue any more, and it still says what holds it", () => {
  const start = { run: "r1", allocation: "a", request: null, isRefused: false };
  const ready = { ...work, start };
  expect(queueOf(ready, { ...line, position: null })).toBeNull();
  expect(queueOf(ready, { ...line, position: null, isStopping: true })).toMatchObject({
    position: null,
    waitsFor: { code: "operating-condition" },
  });
});

test.each<[Owed, step: string]>([
  [{ to: "execution", kind: "check-again", run: "r1", stop: "s1", act: "a" }, "check-again"],
  [{ to: "execution", kind: "environment", run: "r1", need: "n", allocation: "a" }, "environment"],
  [{ to: "engineering", kind: "registration" }, "register-unit"],
  [{ to: "engineering", kind: "block" }, "block"],
  [{ to: "engineering", kind: "unit-ended", endedAt: now }, "end-unit"],
  [{ to: "execution", kind: "unit-ended", endedAt: now }, "end-run-unit"],
  [ofAllocation, "release-slot"],
  [{ to: "ticket", kind: "outcome" }, "read-change"],
])("the step that goes out with %o", (owed, step) => {
  expect(stepOf({ ...owed, number: 1 })).toBe(step);
});

test("the step of a run on its way, and one that broke", () => {
  const start = { run: "r1", allocation: "a", request: null, isRefused: false };
  const request = {} as NonNullable<NonNullable<Work["start"]>["request"]>;
  expect(stepOfStart({ ...work, start })).toBe("register-unit");
  expect(stepOfStart({ ...work, start, registration: "done" })).toBe("read-change");
  expect(stepOfStart({ ...work, start: { ...start, request } })).toBe("start-run");
  expect(brokenStep("level", { times: 2, firstAt: at("09:00"), nextAt: now })).toEqual({
    step: "level",
    failures: 2,
    since: at("09:00"),
    nextAt: now,
    fact: {
      code: "internal-failure",
      text: "um defeito da Factory impede mudar o controle da execução",
    },
  });
});

const unread = "o PR não é lido desde 2026-12-26 08:00 UTC";
test.each<[string, readAt: string | null, since: string, now: string, string | null]>([
  ["29 minutes", at("08:00"), at("07:00"), at("08:29"), null],
  ["31 minutes", at("08:00"), at("07:00"), at("08:31"), unread],
  ["a minute after the Controller starts", at("08:00"), at("09:59"), now, null],
  ["31 minutes after it starts", at("08:00"), at("09:29"), now, unread],
  ["the clock went back", at("11:00"), at("07:00"), now, null],
  ["nobody ever read it, for 29 minutes", null, at("09:31"), now, null],
  ["nobody ever read it, for 31 minutes", null, at("09:29"), now, "o PR ainda não foi lido"],
])("a pull request that nobody reads: %s", (_what, readAt, since, instant, text) => {
  expect(unreadReview(readAt, since, instant)).toBe(text);
});
