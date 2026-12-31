import type { Value } from "../api/types.ts";
import { changeInvocation, changeOccurrence, invocationOf } from "./cessation.ts";
import type { Delegation, Invocation } from "./invocation.ts";
import type { Profile } from "./process.ts";
import { mustCease, type Restriction } from "./recording.ts";
import type { Run } from "./run.ts";

/** Whether the invocation may still act: nobody asked it to end, and the level lets what is under way go on. */
export const mayAct = (run: Run, id: string, restriction: Restriction): boolean =>
  invocationOf(run, id)?.end === null && !mustCease(run, restriction);

export const isInTurn = (run: Run, id: string): boolean =>
  invocationOf(run, id)?.turns.some(({ to }) => to === null) === true;

/** From here on its time counts. */
export const beginTurn = (run: Run, id: string, now: string): Run =>
  changeInvocation(run, id, (each) => ({
    ...each,
    turns: [...each.turns, { from: now, to: null, markedAt: now }],
  }));

/** What the turn brought. `output` undefined: nothing. */
export const deliver = (run: Run, { position }: Invocation, output: Value | undefined): Run =>
  changeOccurrence(run, position, (each) => ({
    ...each,
    delivery: {
      number: (each.delivery?.number ?? 0) + 1,
      judgement: null,
      ...(output !== undefined && { output }),
    },
  }));

export const beginDelegation = (
  run: Run,
  id: string,
  begun: { readonly id: string; readonly agent: string; readonly from: string },
): Run =>
  changeInvocation(run, id, (each) => ({
    ...each,
    delegations: [
      ...each.delegations,
      { ...begun, profile: null, to: null, outcome: null, session: null },
    ],
  }));

/** Only one that goes on changes. */
const changeDelegation = (
  run: Run,
  id: string,
  delegation: string,
  change: Partial<Delegation>,
): Run =>
  changeInvocation(run, id, (each) => ({
    ...each,
    delegations: each.delegations.map((one) =>
      one.id === delegation && one.outcome === null ? { ...one, ...change } : one,
    ),
  }));

export const runDelegationWith = (
  run: Run,
  id: string,
  delegation: string,
  profile: Profile,
): Run => changeDelegation(run, id, delegation, { profile });

export const endDelegation = (
  run: Run,
  id: string,
  delegation: string,
  end: { readonly to: string; readonly outcome: Exclude<Delegation["outcome"], null> },
): Run => changeDelegation(run, id, delegation, end);
