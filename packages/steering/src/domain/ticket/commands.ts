import type { Answer, Errand, Given, Over, Reply } from "../commands/given.ts";
import { closedAs, type Notice } from "./notice.ts";
import type { Ticket } from "./ticket.ts";

const isOver = ({ answer }: Given): boolean =>
  answer !== null && answer !== "pending" && answer.kind !== "errand";

/** After the ones that came before. */
export const given = (ticket: Ticket, command: Omit<Given, "answer">): Ticket => ({
  ...ticket,
  commands: [...ticket.commands, { ...command, answer: null }],
});

/** The oldest first. */
export const undecided = ({ commands }: Ticket): readonly Given[] =>
  commands.filter(({ answer }) => answer === null);

const withAnswers = (ticket: Ticket, answerOf: (command: Given) => Given["answer"]): Ticket => ({
  ...ticket,
  commands: ticket.commands.map((command) => ({ ...command, answer: answerOf(command) })),
});

/** Only who resumes ends a notice about the limit of the whole Work: whatever is known of it, it stays open until then. */
function withoutLimit({ notices, ...ticket }: Ticket, number: number): Ticket {
  const isMeant = (notice: Notice) => notice.number === number && notice.about.key === "limit";
  const left = notices.open.filter(isMeant).flatMap((notice) => closedAs(notice, "resolved"));
  const open = notices.open.filter((notice) => !isMeant(notice));
  return { ...ticket, notices: { ...notices, open, closed: [...notices.closed, ...left] } };
}

export function answered(ticket: Ticket, id: string, answer: Answer): Ticket {
  const command = ticket.commands.find((each) => each.id === id);
  const next = withAnswers(ticket, (each) => (each === command ? answer : each.answer));
  const act = command?.asks.kind === "read" ? command.asks.act : undefined;
  const isResumed = act?.type === "resume-notice" && answer !== "pending";
  return isResumed && answer.kind === "accepted" ? withoutLimit(next, act.notice) : next;
}

export const errandIn = ({ commands }: Ticket, id: string): Errand | undefined => {
  const answer = commands.find((command) => command.id === id)?.answer;
  return typeof answer === "object" && answer?.kind === "errand" ? answer : undefined;
};
/** The ones that somebody else has to carry out. */
export const carrying = (ticket: Ticket): readonly string[] =>
  ticket.commands.flatMap(({ id }) => (errandIn(ticket, id) ? id : []));

/** The unit ended. Who canceled it waited for that: `reply`. Whatever somebody was still to do is not done any more: `over`. */
export const concluded = (ticket: Ticket, reply: Reply, over: Reply): Ticket =>
  withAnswers(ticket, ({ id, answer }) => {
    if (errandIn(ticket, id)) return over;
    return answer === "pending" ? reply : answer;
  });

/** The ones that are over leave the ticket, and are kept one by one. */
export const withoutOver = (
  ticket: Ticket,
): { readonly ticket: Ticket; readonly over: readonly Over[] } => ({
  ticket: { ...ticket, commands: ticket.commands.filter((command) => !isOver(command)) },
  over: ticket.commands.filter((command): command is Over => isOver(command)),
});
