import type { ChangeAroundActivity } from "../api/change-around-activity.ts";
import type { Fact, Position, StopCause } from "../api/types.ts";
import {
  applyRefusal,
  changeOccurrence,
  discarded,
  isBeingLeft,
  occurrenceAt,
  requireEndOf,
} from "./cessation.ts";
import { type Invocation, isCeasing, type RefusedDelivery } from "./invocation.ts";
import { stopWithoutBalance } from "./limits.ts";
import { returnedText } from "./output.ts";
import type { Process } from "./process.ts";
import {
  advanceFrom,
  type Delivery,
  follow,
  type Inspected,
  type Judgement,
  type Result,
  type Run,
} from "./run.ts";
import { noteInspected } from "./saving.ts";
import { type Moment, resolveAt, stopForCondition } from "./stops.ts";

/** How many outputs of an attempt may come back for not being what the process asks. */
const maxResends = 2;

export type Inspection = Awaited<ReturnType<ChangeAroundActivity["inspect"]>>;

const nothingDelivered: Fact = {
  code: "nothing-delivered",
  text: "O agente terminou sem entregar o resultado.",
};
const wrongResult: Fact = {
  code: "wrong-result",
  text: "O resultado veio fora do formato que o processo pede.",
};

const serving = ({ invocations }: Run): Invocation | undefined =>
  invocations.find(({ endedAt }) => endedAt === null);

/** Without the process, nobody knows what the result has to be, nor what comes after it. */
export const isUnreadable = ({ stops }: Run): boolean =>
  stops.some(({ causes }) => causes.some(({ code }) => code === "process-unreadable"));

/**
 * What a delivery waits for. `judge`: its judgement, with its agent waiting for it, or proved to have stopped. `accept`: only its result.
 * null: something else comes first. `isAttended`: whether this Controller still speaks with the agent.
 */
export function nextOf(
  run: Run,
  position: Position,
  isAttended: (invocation: string) => boolean,
): "judge" | "accept" | null {
  const { delivery } = occurrenceAt(run, position);
  if (!delivery || isUnreadable(run)) return null;
  const agent = serving(run);
  if (delivery.judgement?.kind === "approved") return agent ? null : "accept";
  if (delivery.judgement !== null) return null;
  const isStill = agent ? agent.end === null && isAttended(agent.id) : isReadable(run);
  return isStill ? "judge" : null;
}
/** Nobody else is at the sandbox: neither a command that was left there, nor who saves the work before it is left. */
const isReadable = (run: Run) => !run.invocations.some(isCeasing) && !isBeingLeft(run);

const decide = (run: Run, position: Position, judgement: Judgement): Run =>
  changeOccurrence(run, position, (each) => ({
    ...each,
    delivery: each.delivery && { ...each.delivery, judgement },
  }));

/** Its agent, if it is still there, has nothing more to do. Who asked for its end before says why. */
function approve(run: Run, position: Position, inspected: Inspected, at: string): Run {
  const { version, change } = inspected;
  const approved = decide(run, position, { kind: "approved", version, change });
  const agent = serving(run);
  return agent ? requireEndOf(approved, agent.id, { at, cause: "delivered" }) : approved;
}

/**
 * Records the judgement of the last delivery. When it comes after one that could not be made, what kept it from being made is over, unless it is
 * so again. `problems`: of its form, when the inspection accepted what it left. The run as it was: somebody else
 * asked for the end of the agent in the meantime, and only an approval counts beside it.
 */
export function judge(
  asked: Run,
  position: Position,
  inspection: Inspection,
  problems: readonly string[],
  moment: Moment,
): Run {
  // Somebody could look at the work, whatever is wrong with it.
  const isOver = ({ code }: StopCause) =>
    code === "not-preserved" && inspection.kind !== "not-preserved";
  const run = resolveAt(asked, position, isOver);
  const at = moment.now;
  const { delivery, resends } = occurrenceAt(run, position);
  if (inspection.kind === "acceptable" && problems.length === 0)
    return approve(looked(run, delivery), position, inspection, at);
  const agent = serving(run);
  if (agent?.end) return run;

  /** Without an agent to end, what the refusal does comes now. */
  const refuse = (current: Run, refused: RefusedDelivery): Run =>
    agent
      ? requireEndOf(current, agent.id, { at, ...refused })
      : applyRefusal(current, position, refused, moment);

  switch (inspection.kind) {
    case "acceptable": {
      const text = returnedText(problems);
      const returned = decide(looked(run, delivery), position, { kind: "returned", text });
      if (resends < maxResends)
        return changeOccurrence(returned, position, (each) => ({ ...each, resends: resends + 1 }));
      const fact = delivery?.output === undefined ? nothingDelivered : wrongResult;
      return refuse(returned, { cause: "output-rejected", fact });
    }
    case "correctable": {
      const text = returnedText(inspection.reasons.map((reason) => reason.text));
      return decide(run, position, { kind: "returned", text });
    }
    case "not-preserved": {
      const { risk } = inspection;
      const kept = decide(run, position, { kind: "not-preserved" });
      return refuse(kept, { cause: "not-preserved", risk });
    }
    case "integrity-lost": {
      const { fact } = inspection;
      return refuse(markSandbox(run, { hasRefused: true }), { cause: "integrity-lost", fact });
    }
    case "not-inspectable": {
      const lost = changeOccurrence(markSandbox(run, { isLost: true }), position, (each) => ({
        ...each,
        delivery: discarded(each.delivery),
      }));
      const end = { at, cause: "sandbox-lost", failsAttempt: false } as const;
      return agent ? requireEndOf(lost, agent.id, end) : lost;
    }
  }
}

/** Engineering accepted what is there. Without an output it was not asked. */
const looked = (run: Run, delivery: Delivery | null) =>
  delivery?.output === undefined ? run : noteInspected(run);

/** Nothing begins in it any more. */
const markSandbox = (
  run: Run,
  fact: { readonly isLost: true } | { readonly hasRefused: true },
): Run => ({ ...run, sandbox: run.sandbox && { ...run.sandbox, ...fact } });

/** Records the result that was approved, and all that follows from it. */
export function accept(run: Run, position: Position, process: Process, moment: Moment): Run {
  const accepted = changeOccurrence(run, position, ({ delivery, ...each }) => {
    const { version, change } = delivery!.judgement as Extract<Judgement, { kind: "approved" }>;
    const output = delivery!.output as Result["output"];
    return {
      ...each,
      isAttemptOpen: false,
      delay: null,
      delivery: null,
      result: { output, version, change, acceptedAt: moment.now },
    };
  });
  return goOnFrom(accepted, position, process, moment);
}

/**
 * What follows from the result that the activity just got: the decisions, what is due next or the end, and why nothing goes on. Nothing stops an
 * activity that has its result.
 */
export function goOnFrom(run: Run, position: Position, process: Process, moment: Moment): Run {
  // What was brought from the sandbox is not all that is there: only the team says what becomes of the rest.
  const isRest = ({ code }: StopCause) => code === "not-preserved" && !!run.sandbox?.preservation;
  const resolved = resolveAt(run, position, (cause) => !isRest(cause));
  const next = advanceFrom(process, resolved);
  const followed = follow(resolved, next, moment.now);
  if (next.withoutValue !== null) return stopForCondition(followed, next.withoutValue, moment);
  // The reserve may be over since the last message. Until here it held nothing.
  return next.due.reduce(
    (current, due) => stopWithoutBalance(current, due.position, moment),
    followed,
  );
}
