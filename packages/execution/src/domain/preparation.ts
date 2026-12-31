import type { Fact, Position } from "../api/types.ts";
import { changeOccurrence, failAttempt, isHeld, occurrenceAt } from "./cessation.ts";
import type { ImagePreparation, PlacedInputs, PreparedCode, Provided } from "./environment.ts";
import type { Occurrence, Run } from "./run.ts";
import { type FailedOperation, isFailureOf, type Moment, stopForFailure } from "./stops.ts";

/** Whether nothing else can begin in the sandbox: it only waits to be left. */
const isSandboxOver = ({ sandbox, invocations }: Run): boolean =>
  sandbox !== null &&
  (sandbox.isLost ||
    sandbox.hasRefused ||
    invocations.some((each) => each.sandbox === sandbox.resource && each.commands === "abandoned"));

/** A defect of the operation itself does not count: only the loop knows when it is time to try again, and then nothing else may keep it from going on. */
export const isStopped = ({ stops }: Run, position: Position, operation: FailedOperation) =>
  stops.some(
    (stop) =>
      (stop.position === null || stop.position === position) &&
      !stop.causes.every(isFailureOf(operation)),
  );

/** Whether the next thing of the run is that an agent takes this activity forward, now or when what delays it goes away. */
export const isWaitingForAgent = (
  run: Run,
  { position, limits, result, delivery, waiting }: Occurrence,
): boolean =>
  run.outcome === null &&
  run.level.level !== "ended" &&
  result === null &&
  waiting === null &&
  !isHeld(delivery) &&
  // No agent publishes.
  limits.minutes !== null &&
  !isStopped(run, position, "run-activity") &&
  run.invocations.every(({ endedAt }) => endedAt !== null) &&
  !isSandboxOver(run);

/** The number of the attempt that serves it: the open one, or the one to open. */
export const servingAttempt = ({ attempt, isAttemptOpen }: Occurrence): number =>
  isAttemptOpen ? attempt : attempt + 1;

/** For the same reason, the same run: the instant stays. */
export function delayFor(run: Run, position: Position, reason: Fact, now: string): Run {
  const known = occurrenceAt(run, position).delay?.reason;
  if (known?.code === reason.code && known.text === reason.text) return run;
  return changeOccurrence(run, position, (each) => ({ ...each, delay: { reason, since: now } }));
}

/** The applied Definition has another queue for the agent: the first profile is the one in use. */
export const followQueue = (run: Run, position: Position, id: string): Run =>
  changeOccurrence(run, position, (each) => ({
    ...each,
    queue: { id, index: 0, tried: [], withoutQuota: [] },
  }));

/** Only when no need is open. */
export function needEnvironment(run: Run, { now, newId }: Moment): Run {
  const need = newId();
  const event = { kind: "environment-needed", at: now, need } as const;
  return { ...run, need, environmentEvents: [...run.environmentEvents, event] };
}

export const wasProvided = ({ provided }: Run, { need, allocation }: Provided): boolean =>
  provided.some((each) => each.need === need && each.allocation === allocation);

export const isNeeded = (run: Run, need: string): boolean =>
  run.need === need && run.occurrences.some((each) => isWaitingForAgent(run, each));

export const provide = (run: Run, { need, allocation }: Provided): Run => ({
  ...run,
  allocation,
  need: null,
  provided: [...run.provided, { need, allocation }],
});

/** The requester ends the allocation that it had for the need. If the run comes to need one again, it says so again. */
export const withdrawNeed = (run: Run): Run => ({ ...run, need: null });

/** The allocation will never give a sandbox, and none was given under it. */
export function dismissAllocation(run: Run, now: string): Run {
  const event = {
    kind: "environment-released",
    at: now,
    allocation: run.allocation as string,
  } as const;
  return {
    ...run,
    allocation: null,
    sandbox: null,
    environmentEvents: [...run.environmentEvents, event],
  };
}

/** Opens the attempt, if none is open, and gives an identity to the sandbox to ask for, if there is none. */
export function beginPreparation(run: Run, position: Position, { newId }: Moment): Run {
  const opened = changeOccurrence(run, position, (each) => ({
    ...each,
    attempt: servingAttempt(each),
    isAttemptOpen: true,
    delay: null,
    resends: each.isAttemptOpen ? each.resends : 0,
    declarations: each.declarations + (run.sandbox ? 0 : 1),
  }));
  const asked = {
    request: newId(),
    image: null,
    resource: null,
    isLost: false,
    hasRefused: false,
    isSilent: false,
  };
  return { ...opened, sandbox: run.sandbox ?? asked };
}

/** Nothing is asked for under that identity any more. */
export const forgetSandbox = (run: Run): Run => ({ ...run, sandbox: null });

/** The team corrects the files, and the next request names the one that was refused. */
export const refuseImage = (run: Run, position: Position, refusedImage: ImagePreparation): Run =>
  changeOccurrence(forgetSandbox(run), position, (each) => ({ ...each, refusedImage }));

export const chooseImage = (run: Run, image: ImagePreparation): Run => ({
  ...run,
  sandbox: run.sandbox && { ...run.sandbox, image },
});

export const receiveSandbox = (run: Run, position: Position, resource: string): Run =>
  changeOccurrence(
    { ...run, sandbox: run.sandbox && { ...run.sandbox, resource } },
    position,
    (each) => ({ ...each, delay: null }),
  );

/** The attempt failed for good: it ends, and no other one begins alone. */
export function failForGood(run: Run, position: Position, fact: Fact, moment: Moment): Run {
  const failed = changeOccurrence(run, position, (each) => ({ ...each, isAttemptOpen: false }));
  return stopForFailure(failed, occurrenceAt(run, position), fact, moment);
}

/** No sandbox came out of the request, and the attempt ends with it. */
export const failWithoutSandbox = (run: Run, position: Position, fact: Fact, moment: Moment): Run =>
  failAttempt(forgetSandbox(run), position, fact, moment);

/** The sandbox answers, and does not do what the activity needs: it has to be left. */
export const refuseWork = (run: Run, position: Position, fact: Fact, moment: Moment): Run =>
  failAttempt(
    { ...run, sandbox: run.sandbox && { ...run.sandbox, hasRefused: true } },
    position,
    fact,
    moment,
  );

export const receiveCode = (run: Run, position: Position, code: PreparedCode): Run =>
  changeOccurrence(run, position, (each) => ({ ...each, code }));

export const receiveInputs = (run: Run, position: Position, inputs: PlacedInputs): Run =>
  changeOccurrence(run, position, (each) => ({ ...each, inputs }));

/** The name of a folder for the occurrence, in this machine and in the sandbox. */
export const folderOf = (position: Position): string => position.replaceAll("/", "_");
