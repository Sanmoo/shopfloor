import type { NotApplied } from "@factory/administration/api/types";
import type { TicketCommands } from "@factory/steering/api/ticket-commands";
import { quoted } from "./ready-line.ts";
import { reply, type Answer } from "./replies.ts";
import { linesToCopy, note } from "./terminal.ts";
import type { Reply } from "./types.ts";

/** `given`: as the team typed it. */
export function replyToGive(
  answer: Answer<TicketCommands["give"]>,
  given: { readonly ticket: string; readonly text: string },
): Reply | NotApplied {
  const { ticket, text } = given;
  switch (answer.kind) {
    case "accepted":
      return reply(0, answer.text);
    case "refused":
      return reply(2, answer.text, ...(answer.next === null ? [] : [linesToCopy(answer.next)]));
    case "pending":
      return reply(
        0,
        answer.text,
        note(
          `O comando está registrado e continua. Veja o resultado: \`factory ticket ${quoted(ticket)}\`.`,
        ),
      );
    case "malformed":
      return reply(
        2,
        `\`${text}\` não é um comando. Nada foi registrado. Este Ticket aceita:`,
        linesToCopy(...answer.forms),
      );
    case "unknown-ticket":
      return reply(2, `Esta Instalação não conhece o Ticket ${ticket}.`);
    case "unreadable":
      return reply(
        2,
        `O registro do Ticket ${ticket} está estragado. Nada mudou. Os Trabalhos dele estão em \`factory problem\`.`,
      );
    case "not-now":
      return reply(3, "O Controlador está parando e não aceita isto agora. Nada mudou.");
    case "conflict":
    case "stale-epoch":
      return answer;
  }
}
