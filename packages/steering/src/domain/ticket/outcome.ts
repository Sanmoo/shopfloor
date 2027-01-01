import type { Cancellation } from "../texts/cancellation.ts";
import type { LeftAtRisk } from "../texts/left-at-risk.ts";
import { alreadyCanceled, alreadyDelivered, wasCanceled, wasDelivered } from "../texts/reply.ts";
import { concluded } from "./commands.ts";
import type { Intention } from "./effect.ts";
import { owing } from "./effects.ts";
import type { Fact } from "./observation.ts";
import { mayBeRead } from "./notices.ts";
import { type Ticket, unitEnded } from "./ticket.ts";

type OwnCause = Exclude<Cancellation["cause"], { cycle: number }>["code"];

/** How a Work of the ticket ended, with what its comment says. */
export type Heard = Pick<Cancellation, "unit" | "cycle" | "code" | "nextLabel"> & {
  readonly kind: "delivered" | "canceled";
  readonly cause: Fact;
  readonly pullRequest:
    | (NonNullable<Cancellation["pullRequest"]> & { readonly url: string })
    | null;
  /** What is still only in a sandbox. null: nothing. */
  readonly risk: LeftAtRisk["risk"] | null;
};

const withDelivery = (ticket: Ticket, { unit, cycle, pullRequest }: Heard): Ticket => ({
  ...ticket,
  delivered: ticket.delivered ?? { cycle, url: pullRequest!.url },
  // One that was refused for another reason is refused for this one now.
  evaluation: null,
  // Nobody reads that it was canceled, if that did not go out yet.
  effects: ticket.effects.filter(
    ({ intention }) => intention.type !== "cancellation" || intention.unit !== unit,
  ),
});

/** What the team reads, or nothing: in a ticket that left the source the Factory does not write. */
function cancellationOf(ticket: Ticket, heard: Heard, label: string): readonly Intention[] {
  const { delivered, observation, notices } = ticket;
  const { item } = observation;
  const { unit, cycle, cause, pullRequest, code, risk, nextLabel } = heard;
  if (cause.code === "out-of-source") return [];
  // Whoever canceled it, with a delivery this is what matters from now on.
  const why: Cancellation["cause"] = delivered
    ? { code: "delivered-elsewhere", cycle: delivered.cycle, pullRequestUrl: delivered.url }
    : { code: cause.code as OwnCause };
  const shown: Intention = {
    type: "cancellation",
    unit,
    cycle,
    cause: why,
    label,
    nextLabel,
    isTicketClosed: item.kind === "found" && !item.isOpen,
    pullRequest,
    code,
    isAtRisk: risk !== null,
    superseded: notices.open.flatMap((notice) =>
      notice.number !== null && mayBeRead(ticket, notice) ? `a${notice.number}` : [],
    ),
  };
  return [shown];
}

/** Nobody reads a comment of cancellation in a ticket that was delivered: this is who says it. Only the first time that the ticket hears of it. */
function leftBehind({ open, delivered }: Ticket, heard: Heard): readonly Intention[] {
  const { kind, unit, cycle, pullRequest, risk } = heard;
  const isFirst = open?.unit === unit || delivered === null;
  if (kind !== "delivered" || risk === null || !isFirst) return [];
  return [{ type: "left-at-risk", unit, cycle, pullRequest: pullRequest!.number, risk }];
}

/**
 * The Work ended, or was delivered after that. The same again changes nothing. What removes the label is recorded together with the end of the unit:
 * otherwise the old label would admit the ticket again. So is the reply to who canceled it: before this, a merge could still change it.
 */
export function outcomeHeard(
  ticket: Ticket,
  heard: Heard,
  tools: { readonly draw: () => string; readonly now: string },
): Ticket {
  const { open } = ticket;
  const isDelivered = heard.kind === "delivered";
  const known = isDelivered ? withDelivery(ticket, heard) : ticket;
  const close: readonly Intention[] = known.delivered ? [{ type: "close" }] : [];
  const left = leftBehind(ticket, heard);
  if (open?.unit !== heard.unit)
    return owing(known, open === null ? [...left, ...close] : left, tools);
  const { label } = open.binding;
  const comment = isDelivered ? [] : cancellationOf(ticket, heard, label);
  const intentions = [{ type: "admission-label", label } as const, ...comment, ...left, ...close];
  const reply = isDelivered
    ? wasDelivered(heard.cycle, heard.pullRequest!.number)
    : wasCanceled(heard.cycle);
  // The comment is still to go out.
  const over = isDelivered ? alreadyDelivered(heard.cycle) : alreadyCanceled(heard.cycle, false);
  return owing(concluded(unitEnded(known), heard, { reply, over }), intentions, tools);
}
