import type { KnownTicket, TicketEffect } from "../../api/ticket-situation.ts";
import type { OpenNotice, TicketRef } from "../../api/types.ts";
import type { Written } from "../commands/command.ts";
import type { Given } from "../commands/given.ts";
import { commandLine } from "../texts/command.ts";
import { effectFacts, isStoppingFact } from "../texts/situation.ts";
import type { Effect } from "./effect.ts";
import { holds, isOutOfSource } from "./effects.ts";
import { type ShownNotice, shownIn } from "./notices.ts";
import type { Ticket } from "./ticket.ts";

export const refOf = (id: string, { page: { reference, title, url } }: Ticket): TicketRef => ({
  id,
  reference,
  title,
  url,
});

/** Whether this command would be taken now. `<n>`: whatever number the team writes there. */
export type Takes = (form: Written) => boolean;

/**
 * What goes on from a notice, and then what only fixes a limit. A notice speaks of one cause: another one of the same stop may need a number that it
 * does not ask for.
 */
function formsOf({ number, forms }: ShownNotice, takes: Takes): readonly Written[] {
  if (number === null) return [];
  const resume = `a${number} resume` as const;
  const isResume = (form: Written) => form.startsWith(resume);
  const going = [
    ...forms.filter(isResume),
    `${resume} minutes <n>`,
    `${resume} cost <n>`,
    `${resume} minutes <n> cost <n>`,
  ] as const;
  const first = going.find(takes);
  const limits = (["minutes", "cost"] as const)
    .filter((limit) => [...forms, first].some((form) => form?.includes(`${limit} <n>`)))
    .map((limit) => `a${number} limit ${limit} <n>` as const);
  const others = forms.filter((form) => !isResume(form));
  return [...(first ? [first] : []), ...[...others, ...limits].filter(takes)];
}

const openNotice = (notice: ShownNotice, { page }: Ticket, takes: Takes): OpenNotice => {
  const { number, code, title, who, openedAt } = notice;
  return {
    notice: number === null ? null : `a${number}`,
    code,
    title,
    who,
    openedAt,
    acts: formsOf(notice, takes).map((form) => commandLine(page.reference, form)),
  };
};
/** The oldest first. */
export const noticesShown = (ticket: Ticket, takes: Takes): readonly OpenNotice[] =>
  shownIn(ticket).map((notice) => openNotice(notice, ticket, takes));
/** With everything that each one says. */
export const noticesTold = (ticket: Ticket, takes: Takes): KnownTicket["notices"] =>
  shownIn(ticket).map((notice) => {
    const { what, lines, quoted } = notice;
    return { ...openNotice(notice, ticket, takes), what, lines, quoted };
  });

/** What is still to be written in the ticket. `isStopping`: the Installation writes nothing now. */
export function effectsShown(ticket: Ticket, isStopping: boolean): readonly TicketEffect[] {
  const stateOf = ({ refusal, nextAt, sending }: Effect) => {
    if (refusal !== null) return { state: "failed", fact: effectFacts.refused(refusal) } as const;
    if (nextAt === null) return { state: "exhausted", fact: effectFacts.exhausted } as const;
    if (sending) return { state: "uncertain", fact: effectFacts.uncertain } as const;
    return isStopping
      ? ({ state: "waiting", fact: isStoppingFact } as const)
      : ({ state: "due", fact: null } as const);
  };
  // The next step of the others only ends them.
  const lasting = isOutOfSource(ticket)
    ? []
    : ticket.effects.filter((effect) => holds(ticket, effect));
  return lasting.map((effect) => {
    const { intention, since, nextAt } = effect;
    return { type: intention.type, since, nextAt, ...stateOf(effect) };
  });
}

/** What the team gave, and what came of it. */
export function commandShown({ by, at, text, answer }: Given): KnownTicket["commands"][number] {
  const given = { by, at, text };
  if (answer === null) return { ...given, state: "received", result: null };
  // Only its end, or who carries it out, says what came of it.
  if (answer === "pending" || answer.kind === "errand")
    return { ...given, state: "pending", result: null };
  return { ...given, state: answer.kind, result: answer.text };
}
