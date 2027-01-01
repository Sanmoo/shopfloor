import type { KnownTicket } from "@factory/steering/api/ticket-situation";
import type { Who } from "@factory/steering/api/types";
import type { Block } from "./api/types.ts";
import { table } from "./blocks.ts";
import type { Common } from "./screen.ts";

const whoSolves: Record<Who, string> = {
  ticket: "quem cuida do Ticket",
  repository: "quem cuida do repositório no GitHub",
  installation: "quem administra a Instalação",
  nobody: "ninguém, resolve-se sozinho",
};

type Notice = KnownTicket["notices"][number];

/** What is too long for the table. */
const textsOf = ({ notice, title, lines, quoted }: Notice): readonly Block[] => {
  const heading = notice ? `Aviso ${notice}` : title;
  return [
    ...(lines.length === 0 ? [] : [{ heading, text: lines.join("\n") }]),
    // Apart: what somebody else wrote may look like an exit that the Factory offers.
    ...quoted.map(({ from, text }) => ({ heading: `${heading}: ${from}`, text })),
  ].map((block) => ({ kind: "text", ...block }));
};

/** What each open notice of a ticket says, whole. */
export const noticesOf = (
  { notices }: Pick<KnownTicket, "notices">,
  show: Common["show"],
): readonly Block[] => [
  table(
    "Avisos",
    ["Aviso", "Título", "O que houve", "Quem resolve", "Desde"],
    notices.map(({ notice, title, what, who, openedAt }) => [
      notice,
      title,
      what,
      whoSolves[who],
      show(openedAt),
    ]),
    { main: "Título", next: notices.map(({ acts }) => acts) },
  ),
  ...notices.flatMap(textsOf),
];
