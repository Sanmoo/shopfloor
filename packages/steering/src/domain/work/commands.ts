import type { Answer, Reply, WorkAct } from "../commands/given.ts";
import { resumeLine } from "../texts/notice-reply.ts";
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
import { mentionedIn, shownIn } from "../ticket/notices.ts";
import type { Ticket } from "../ticket/ticket.ts";
import { lackingInAll, limitIn, limited, withLimits } from "./due.ts";
import { type Around, askedOf, type Obeyed } from "./errand.ts";
import { goingOn } from "./status.ts";
import { canceled, interrupted, isRestricted, resumed, type Work } from "./work.ts";

/** Why the Work does not take the act. null: it does. */
function refusalOf(work: Work, act: WorkAct, ticket: Ticket): Reply | null {
  const { cycle, status, outcome } = work;
  if (outcome?.kind === "delivered") return alreadyDelivered(cycle);
  // Also of one that ended: until the ticket hears it, a merge may still change it, and the team reads nothing of it there.
  if (status !== "active") return alreadyCanceling(cycle);
  const isInterrupted = isRestricted(work, "interrupted");
  if (act.type === "interrupt" && isInterrupted) return alreadyInterrupted(cycle);
  if (act.type === "resume" && !isInterrupted) {
    const acts = shownIn(ticket).flatMap((notice) => notice.acts);
    return notInterrupted(
      cycle,
      acts.filter((line) => line.includes(" resume")),
    );
  }
  return null;
}

/** To any act on one that the ticket knows to be over. `hasComment`: false while the comment of its cancellation is not there. */
export function alreadyOver({ cycle, outcome }: Work, hasComment: boolean): Reply {
  const { kind, cause } = outcome!;
  return kind === "delivered"
    ? alreadyDelivered(cycle)
    : alreadyCanceled(cycle, hasComment && cause.code !== "out-of-source");
}

const byOperator = { code: "canceled-by-operator", text: "cancelado na Instalação" };

/** With a notice about the limit of the whole Work, another one does not resume it: who only fixes it reads what does. */
function resumingLimit(work: Work, { page, notices }: Ticket): readonly string[] {
  const notice = notices.open.find(({ about }) => about.key === "limit");
  return notice ? [resumeLine(notice.number!, lackingInAll(work), page.reference)] : [];
}

function taken(work: Work, act: WorkAct, around: Around): Obeyed {
  const { cycle, limits } = work;
  const { ticket, now, settle } = around;
  const { reference } = ticket.page;
  switch (act.type) {
    case "interrupt":
      return { next: settle(interrupted(work, now)), answer: wasInterrupted(cycle, reference) };
    case "resume": {
      const next = settle(resumed(work));
      const rest = goingOn(next, shownIn(ticket), { ticket: reference, now });
      return { next, answer: wasResumed(cycle, rest) };
    }
    case "cancel":
      return { next: settle(canceled(work, byOperator)), answer: "pending" };
    case "limit": {
      const { limit, value } = act.limit;
      const next = settle(limited(work, withLimits(limits, [act.limit])));
      const change = [limitIn(limits, limit)!, value] as const;
      return { next, answer: wasLimited(cycle, limit, change, resumingLimit(next, ticket)) };
    }
    case "resume-notice":
    case "limit-notice":
    case "discard-notice": {
      const mentioned = mentionedIn(ticket, act.notice);
      return mentioned.kind === "open"
        ? askedOf(work, act, mentioned, around)
        : { next: settle(work), answer: mentioned };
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
  const refusal = refusalOf(work, act, around.ticket);
  const { next, answer } = refusal
    ? { next: around.settle(work), answer: refusal }
    : taken(work, act, around);
  return { ...next, commands: [...next.commands, { id, answer }] };
}
