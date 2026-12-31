import type { KnownRun, OccurrenceState } from "../../src/api/run-situation.ts";
import type { Fact } from "../../src/api/types.ts";
import type { Occurrence, Run } from "../../src/domain/run.ts";
import { sampleStop } from "../../api-test/run-events.ts";
import {
  runSituationContractTests,
  runSituationStandIn,
  sampleSituation,
} from "../../api-test/run-situation.ts";
import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { delays, quotaDelay } from "../../src/domain/delays.ts";
import { expect, test } from "vitest";
import { finished } from "../finished.ts";
import { invocation, occurrence, profile, publication, resultWith } from "../invocation.ts";
import { requestOf } from "../request.ts";
import { stopFor } from "../stops.ts";
import { executionFor, instant, startedExecutionFor } from "./execution.ts";

const later = "2026-12-30T11:00:00.000Z";
const until = "2026-12-30T15:00:00.000Z";

const quota = {
  kind: "quota",
  since: instant,
  agent: "builder",
  queue: "q1",
  models: [profile],
} as const;

runSituationContractTests("stand-in", async () => {
  const situation = runSituationStandIn();
  const begin = async (run: string, known: Partial<KnownRun>) => {
    situation.kept.set(run, { ...sampleSituation, native: [], stops: [], ...known });
    return run;
  };
  const activity = (state: OccurrenceState, reason: Fact | null = null) => ({
    position: "0",
    step: "build",
    state,
    since: instant,
    delay: reason ? { reason, since: instant, until: null } : null,
  });
  const reasons: { readonly [State in OccurrenceState]?: Fact } = {
    due: delays.allocation,
    waiting: delays.publication,
  };
  const delay = {
    reason: quotaDelay("claude-opus-5-5", until),
    since: instant,
    until,
  };
  const [cause, other] = [sampleStop("attempts-exhausted"), sampleStop("queue-exhausted")];
  return {
    situation,
    begin: {
      sample: () => begin("r1", sampleSituation),
      withActivity: (state) =>
        begin("r2", {
          occurrences: [activity(state, reasons[state])],
          stops: state === "stopped" ? [cause] : [],
        }),
      ofState: (state) =>
        begin("r1", { state, stops: state === "open" || state === "ending" ? [cause] : [] }),
      withTwoCauses: () =>
        begin("r1", { stops: [{ ...cause, causes: [...cause.causes, ...other.causes] }] }),
      withoutQuota: () => begin("r1", { occurrences: [{ ...activity("waiting"), delay }] }),
      withoutQuotaNorBalance: () =>
        begin("r1", {
          occurrences: [{ ...activity("stopped"), since: later, delay }],
          stops: [cause],
        }),
    },
    damage: async (run) => void situation.kept.set(run, "unreadable"),
  };
});

runSituationContractTests("real", async (t) => {
  const { module, definitionContent, runs, records, damage } = await executionFor(t);
  definitionContent.keep(sampleDefinition());
  records.keepQuota(profile, { failedAt: instant, until });
  const begin = async (run: string, change: (run: Run) => Run) => {
    await module().workRuns.implement(requestOf(run, run.replace("r", "u")));
    runs.update(run, change);
    return run;
  };
  const withActivity = (each: Partial<Occurrence>) => (run: Run) => ({
    ...run,
    occurrences: [occurrence(each)],
  });
  const moment = { now: instant, newId: () => "s1" };
  const ended = { version: 1, level: "ended" } as const;
  const states: Readonly<Record<OccurrenceState, (run: Run) => Run>> = {
    due: withActivity({ delay: { reason: delays.allocation, since: instant } }),
    "in-progress": (run) => ({ ...withActivity({})(run), invocations: [invocation()] }),
    waiting: withActivity({ waiting: { kind: "publication", since: instant } }),
    stopped: (run) => stopFor(withActivity({})(run), ["failed"], moment),
    done: withActivity({ result: resultWith(true) }),
    // It waited, and does not any more.
    superseded: (run) => ({ ...withActivity({ waiting: quota })(run), level: ended }),
  };
  return {
    situation: module().runSituation,
    begin: {
      sample: () =>
        begin("r1", (run) => ({
          ...run,
          occurrences: [
            occurrence({
              since: "2026-12-30T10:30:00.000Z",
              result: resultWith(true),
              spent: { seconds: 1800, costMicroUsd: 3_200_000, unknownMessages: 2 },
            }),
            occurrence({
              position: "1/otherwise/0",
              step: "publish",
              since: "2026-12-30T10:31:00.000Z",
              publication: publication({
                phase: "applied",
                answer: {
                  kind: "held",
                  number: 1,
                  fact: { code: "a-code", text: "um texto" },
                  details: null,
                },
              }),
            }),
          ],
          stops: sampleSituation.stops,
        })),
      withActivity: (state) => begin("r2", states[state]),
      ofState: (state) =>
        begin("r1", (run) => {
          const stopped = stopFor(run, ["failed"], moment);
          if (state === "open") return stopped;
          return state === "ending" ? { ...stopped, level: ended } : finished(stopped, state);
        }),
      withTwoCauses: () =>
        begin("r1", (run) => stopFor(run, ["attempts-exhausted", "queue-exhausted"], moment)),
      withoutQuota: () => begin("r1", withActivity({ waiting: quota })),
      withoutQuotaNorBalance: () => {
        const waiting = withActivity({ since: later, waiting: quota });
        return begin("r1", (run) => stopFor(waiting(run), ["time-exhausted"], moment));
      },
    },
    damage: async (run) => void damage(run),
  };
});

test("the Installation is stopping, and nothing of the run says it: who reads it knows", async (t) => {
  const { module, records, runs } = await startedExecutionFor(t);
  runs.update("r1", (run) => ({ ...run, occurrences: [occurrence()] }));
  records.restrict({ start: true, finish: true });
  const { runSituation, runHistory } = module();
  expect(await runSituation.read({ run: "r1" })).toMatchObject({
    occurrences: [{ state: "due", delay: { reason: delays.stopping } }],
  });
  expect(await runHistory.read({ unit: "u1" })).toMatchObject({
    runs: [{ occurrences: [{ state: "due" }] }],
  });
});

test("the hour of the quota came, and the Controller did not look yet: it still says why it waits", async (t) => {
  const { module, records, runs } = await startedExecutionFor(t);
  const waiting = occurrence({ since: later, waiting: quota });
  records.keepQuota(profile, { failedAt: instant, until: instant });
  runs.update("r1", (run) => ({ ...run, occurrences: [waiting] }));
  const read = () => module().runSituation.read({ run: "r1" });
  const reason = {
    code: "model-quota-over",
    text: "A espera pela cota acabou. A Factory já pode continuar, com o Controlador rodando.",
  };
  expect(await read()).toMatchObject({
    occurrences: [{ state: "waiting", delay: { reason, since: instant, until: null } }],
  });
  // It would not go on: the stop says why.
  runs.update("r1", (run) => stopFor(run, ["time-exhausted"], { now: later, newId: () => "s1" }));
  expect(await read()).toMatchObject({ occurrences: [{ state: "stopped", delay: null }] });
});
