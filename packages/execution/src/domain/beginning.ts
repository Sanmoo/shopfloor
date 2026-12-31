import type { Position } from "../api/types.ts";
import { changeInvocation, changeOccurrence, occurrenceAt } from "./cessation.ts";
import type { Invocation, ProcessIdentity } from "./invocation.ts";
import type { Profile } from "./process.ts";
import type { Occurrence, Run } from "./run.ts";

/** The profile with which an agent goes, and where it is in the queue. `tried`: the ones that failed until there. */
export type ChosenProfile = Pick<Exclude<Occurrence["queue"], null>, "index" | "tried"> & {
  readonly profile: Profile;
};

/** One more invocation of the open attempt, in the sandbox of the run. Its process does not exist yet. */
export function beginInvocation(
  run: Run,
  position: Position,
  { id, profile, index, tried }: ChosenProfile & { readonly id: string },
  now: string,
): Run {
  const { attempt, queue } = occurrenceAt(run, position);
  const invocation: Invocation = {
    id,
    position,
    attempt,
    sandbox: run.sandbox!.resource!,
    profile,
    beganAt: now,
    process: null,
    grants: [],
    turns: [],
    end: null,
    goneAt: null,
    endedAt: null,
    commands: "unproven",
    session: null,
    delegations: [],
    calls: [],
  };
  const chosen = changeOccurrence(run, position, (each) => ({
    ...each,
    queue: { ...queue!, index, tried },
    delay: null,
  }));
  return { ...chosen, invocations: [...run.invocations, invocation] };
}

/** An access that it is going to ask for. One that has to end asks for nothing more. */
export const nameGrant = (run: Run, id: string, grant: string): Run =>
  changeInvocation(run, id, (each) =>
    each.end === null ? { ...each, grants: [...each.grants, grant] } : each,
  );

/** Its process answered, and who it is. */
export const identify = (run: Run, id: string, process: ProcessIdentity): Run =>
  changeInvocation(run, id, (each) => ({ ...each, process }));

/** What anyone else sees of the run: `id` has just begun, and only it has not ended. */
export const without = (run: Run, id: string | undefined): Run => ({
  ...run,
  invocations: run.invocations.filter((each) => each.id !== id),
});

/** The last invocation whose agent worked on the activity: what it left behind is for the next one to know. */
export const lastAtWork = ({ invocations }: Run, position: Position): Invocation | undefined =>
  invocations.findLast((each) => each.position === position && each.turns.length > 0);
