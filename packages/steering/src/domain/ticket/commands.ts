import type { Answer, Given, Over, Reply } from "../commands/given.ts";
import type { Ticket } from "./ticket.ts";

const isOver = (command: Given): command is Over =>
  command.answer !== null && command.answer !== "pending";

/** After the ones that came before. */
export const given = (ticket: Ticket, command: Omit<Given, "answer">): Ticket => ({
  ...ticket,
  commands: [...ticket.commands, { ...command, answer: null }],
});

/** The oldest first. */
export const undecided = ({ commands }: Ticket): readonly Given[] =>
  commands.filter(({ answer }) => answer === null);

export const answered = (ticket: Ticket, id: string, answer: Answer): Ticket => ({
  ...ticket,
  commands: ticket.commands.map((command) =>
    command.id === id ? { ...command, answer } : command,
  ),
});

/** The unit ended: it is what they waited for. */
export const concluded = (ticket: Ticket, reply: Reply): Ticket => ({
  ...ticket,
  commands: ticket.commands.map((command) =>
    command.answer === "pending" ? { ...command, answer: reply } : command,
  ),
});

/** The ones that are over leave the ticket, and are kept one by one. */
export const withoutOver = (
  ticket: Ticket,
): { readonly ticket: Ticket; readonly over: readonly Over[] } => ({
  ticket: { ...ticket, commands: ticket.commands.filter((command) => !isOver(command)) },
  over: ticket.commands.filter(isOver),
});
