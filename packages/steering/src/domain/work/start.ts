import { delay, observation } from "@factory/shared/retry";
import { secondsAfter } from "../trouble.ts";
import type { RunRequest } from "./run.ts";
import { begun, type FailedStep, levelled, owing, runAsked, seeking, type Work } from "./work.ts";

/** What another module answered instead of doing its part. undefined: nothing. */
export type Refusal = { readonly kind?: string; readonly reason?: string } | undefined;

/**
 * The same step waits longer each time. After a conflict it waits for a person: the same request would hear the same. The pull requests begin at the
 * second wait: the fifth reading is then half an hour after the first, and with the longest cadence Engineering may need that long to say where one went.
 */
export function failing(work: Work, step: FailedStep["step"], why: Refusal, now: string): Work {
  const first = { failures: 0, since: now };
  const { failures, since: began } = work.failed?.step === step ? work.failed : first;
  // One from the future was kept before the clock went back: until then, every try would be due at once.
  const since = began > now ? now : began;
  const { kind: code = null, reason = null } = why ?? {};
  const wait = delay(observation, step === "integration" ? failures + 1 : failures) as number;
  const retryAt = code === "conflict" ? null : secondsAfter(now, wait);
  return { ...work, failed: { step, failures: failures + 1, since, retryAt, code, reason } };
}

/** Each step is of a run that is still on its way: it may have been given up, or be over, while somebody answered. */
const ofStart =
  <Rest extends readonly unknown[]>(step: (work: Work, ...rest: Rest) => Work) =>
  (work: Work, run: string, ...rest: Rest): Work =>
    work.start?.run === run ? step(work, ...rest) : work;

/** As if nobody had prepared it: it counts in nothing, and its slot goes back. Only of a run that nobody can begin any more. */
function discarded(work: Work): Work {
  const { run, allocation } = work.start!;
  const runs = work.runs.filter((each) => each.run !== run);
  const currentRun = work.currentRun?.run === run ? null : work.currentRun;
  const without = { ...work, start: null, runs, currentRun };
  return owing(without, { to: "resources", kind: "end-allocation", allocation });
}

/** It did not get to ask for the run. Another one is prepared later. */
export const notPrepared = ofStart(
  (work, step: FailedStep["step"], why: Refusal, now: string): Work =>
    failing(discarded(work), step, why, now),
);

/** The file with the request is not what the Factory kept: until a person looks, to try again would find the same. */
export const requestLost = ofStart((work, now: string): Work =>
  seeking({ ...work, requestLostSince: now }, null),
);

/** Recorded before the request goes out for the first time. */
export const startAsked = ofStart((work, request: RunRequest): Work => {
  const start = { ...work.start!, request };
  const { run, allocation } = start;
  return { ...runAsked(work, { run, allocation, ...request.reserve }), start };
});

/** Execution has it. */
export const startAccepted = ofStart((work): Work => ({ ...work, ...begun(work) }));

/** Execution did not take it. A request that is late could still begin it, and so it ends there first. */
export const startRefused = ofStart((work, why: Refusal, now: string): Work => {
  const failed = failing(work, "start-run", why, now);
  return failed.failed!.retryAt === null
    ? failed
    : levelled({ ...failed, start: { ...work.start!, isRefused: true } });
});

/** Execution knows that it is over, and never began it. */
export const startEnded = ofStart(discarded);
