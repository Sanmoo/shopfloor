import type { Answer, Reply, WorkAct } from "../commands/given.ts";
import {
  alreadyCanceled,
  alreadyCanceling,
  alreadyDelivered,
  alreadyInterrupted,
  notInterrupted,
  wasInterrupted,
  wasLimited,
  wasResumed,
} from "../texts/reply.ts";
import { limited } from "./due.ts";
import { resumedText } from "./status.ts";
import { canceled, interrupted, isRestricted, resumed, type Work } from "./work.ts";

/** Why the Work does not take the act. null: it does. */
function refusalOf(work: Work, act: WorkAct): Reply | null {
  const { cycle, status, outcome } = work;
  if (outcome?.kind === "delivered") return alreadyDelivered(cycle);
  // Also of one that ended: until the ticket hears it, a merge may still change it, and the team reads nothing of it there.
  if (status !== "active") return alreadyCanceling(cycle);
  const isInterrupted = isRestricted(work, "interrupted");
  if (act.type === "interrupt" && isInterrupted) return alreadyInterrupted(cycle);
  if (act.type === "resume" && !isInterrupted) return notInterrupted(cycle);
  return null;
}

/** To any act on one that the ticket knows to be over. `hasComment`: false while the comment of its cancellation is not there. */
export function alreadyOver({ cycle, outcome }: Work, hasComment: boolean): Reply {
  const { kind, cause } = outcome!;
  return kind === "delivered"
    ? alreadyDelivered(cycle)
    : alreadyCanceled(cycle, hasComment && cause.code !== "out-of-source");
}

/** `ticket`: its reference. `settle`: what follows by itself from what was done to the Work. */
type Around = {
  readonly ticket: string;
  readonly now: string;
  readonly settle: (work: Work) => Work;
};
type Obeyed = { readonly next: Work; readonly answer: Answer };
const byOperator = { code: "canceled-by-operator", text: "cancelado na Instalação" };

function taken(work: Work, act: WorkAct, { ticket, now, settle }: Around): Obeyed {
  const { cycle, limits } = work;
  switch (act.type) {
    case "interrupt":
      return { next: settle(interrupted(work, now)), answer: wasInterrupted(cycle, ticket) };
    case "resume": {
      const next = settle(resumed(work));
      return { next, answer: wasResumed(next, resumedText(next)) };
    }
    case "cancel":
      return { next: settle(canceled(work, byOperator)), answer: "pending" };
    case "limit": {
      const { limit, value } = act.limit;
      const amount = limit === "minutes" ? "minutes" : "costMicroUsd";
      const next = settle(limited(work, { ...limits, [amount]: value }));
      return { next, answer: wasLimited(cycle, limit, [limits[amount], value]) };
    }
  }
}

export const answerIn = ({ commands }: Work, id: string): Answer | undefined =>
  commands.find((command) => command.id === id)?.answer;

/** The answer stays in the Work: the same command, decided again after a fall, hears it, and changes nothing. */
export function obeyed(
  work: Work,
  { id, act }: { readonly id: string; readonly act: WorkAct },
  around: Around,
): Work {
  const refusal = refusalOf(work, act);
  const { next, answer } = refusal
    ? { next: around.settle(work), answer: refusal }
    : taken(work, act, around);
  return { ...next, commands: [...next.commands, { id, answer }] };
}
