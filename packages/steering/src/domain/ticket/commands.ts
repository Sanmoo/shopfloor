import type {
  Answer,
  Carried,
  Errand,
  Given,
  Over,
  Reply,
  WorkDiscard,
} from "../commands/given.ts";
import { lossText } from "../texts/discard.ts";
import { closedAs, type Notice } from "./notice.ts";
import type { Ticket } from "./ticket.ts";

export const isReply = (answer: Given["answer"]): answer is Reply =>
  typeof answer === "object" && (answer?.kind === "accepted" || answer?.kind === "refused");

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

export function carriedIn({ commands }: Ticket, id: string): Carried | undefined {
  const answer = commands.find((command) => command.id === id)?.answer ?? null;
  return answer === null || answer === "pending" || isReply(answer) ? undefined : answer;
}
export const errandIn = (ticket: Ticket, id: string): Errand | undefined => {
  const carried = carriedIn(ticket, id);
  return carried?.kind === "errand" ? carried : undefined;
};
/** The ones that somebody else has to carry out. */
export const carrying = (ticket: Ticket): readonly string[] =>
  ticket.commands.flatMap(({ id }) => (carriedIn(ticket, id) ? id : []));

/** What becomes of it when its Work ends: nothing more is done for it. Only a loss that the team accepted still holds: it is about what stays there. */
function endedWith(
  { tasks: [task], loss }: Errand,
  { unit, cycle }: Pick<WorkDiscard, "unit" | "cycle">,
  over: Reply,
): Answer {
  if (task?.kind === "discard" && task.code !== null) {
    const { episode, code } = task;
    return { kind: "discard-work", unit, cycle, episode, code };
  }
  return loss ? { ...over, text: `${over.text} ${lossText(loss)}` } : over;
}
/** The unit ended. Who canceled it waited for that: `reply`. `over`: for who asked for something else. */
export const concluded = (
  ticket: Ticket,
  of: Pick<WorkDiscard, "unit" | "cycle">,
  { reply, over }: Record<"reply" | "over", Reply>,
): Ticket =>
  withAnswers(ticket, ({ id, answer }) => {
    const errand = errandIn(ticket, id);
    if (errand) return endedWith(errand, of, over);
    return answer === "pending" ? reply : answer;
  });

/** The ones that are over leave the ticket, and are kept one by one. */
export const withoutOver = (
  ticket: Ticket,
): { readonly ticket: Ticket; readonly over: readonly Over[] } => ({
  ticket: { ...ticket, commands: ticket.commands.filter(({ answer }) => !isReply(answer)) },
  over: ticket.commands.filter((command): command is Over => isReply(command.answer)),
});
