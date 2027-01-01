import type { RecordsClosure } from "@factory/administration/api/records-closure";
import type { Item } from "@factory/administration/api/types";
import { commandLine } from "../domain/texts/command.ts";
import { quoted } from "../domain/texts/parts.ts";
import type { Given } from "../domain/commands/given.ts";
import { carrying, undecided } from "../domain/ticket/commands.ts";
import type { Effect } from "../domain/ticket/effect.ts";
import { lastingEffects } from "../domain/ticket/effects.ts";
import type { Ticket } from "../domain/ticket/ticket.ts";
import { owedReceivers, type Work } from "../domain/work/work.ts";
import type { CycleRecords, TicketRepository, WorkRepository } from "./ports.ts";

// The records are closed with the Controller stopped, and then nothing goes on by itself.
const wait = "Inicie o Controlador e espere.";
const howToRepair = "Siga «Registro estragado», no guia de instalação.";

function nameOf({ notices }: Ticket, { id, intention }: Effect): string {
  switch (intention.type) {
    case "claim":
      return "Reivindicação";
    case "notice": {
      const number = notices.open.find((notice) => notice.id === id)?.number;
      return number ? `Aviso a${number}` : "Aviso";
    }
    case "admission-label":
      return "Retirada da label";
    case "cancellation":
      return "Comentário de cancelamento";
    case "left-at-risk":
      return `Aviso do que w${intention.cycle} deixou por guardar`;
    case "close":
      return "Fechamento do Ticket";
  }
}

/** Without its authorization, a Work cancels itself as soon as it goes on. One whose ticket was closed first asks whether it was delivered. */
const isLeaving = ({ open }: Ticket): boolean => {
  const code = open?.withdrawal?.code;
  return code !== undefined && code !== "ticket-closed";
};

/**
 * One for each Work, whatever it still owes: that goes away with its end. `work`: undefined when it is about to be born. `ticket`: null when its record is
 * damaged, and it takes no command.
 */
function missingInWork(
  work: Work | undefined,
  ticket: Ticket | null,
): Omit<Item, "subject"> | null {
  const status = work?.status ?? "active";
  if (status === "ended" && owedReceivers(work!).length === 0) return null;
  const cause = status === "ended" ? "Falta avisar os outros módulos." : "Não terminou.";
  if (ticket === null) return { cause, action: howToRepair };
  const isTaken = status === "active" && !isLeaving(ticket);
  const line = commandLine(ticket.page.reference, "cancel");
  return { cause, action: isTaken ? `Cancele: \`${line}\`.` : wait };
}

/** `hasSource`: the Factory still reads its repository. */
function missingInTicket(ticket: Ticket, hasSource: boolean): readonly Item[] {
  const { reference } = ticket.page;
  const going = carrying(ticket);
  const itemOf = ({ text }: Given, cause: string) => ({
    subject: `Comando ${quoted(text)} em ${reference}`,
    cause,
    action: wait,
  });
  return [
    ...undecided(ticket).map((command) => itemOf(command, "Ainda não foi decidido.")),
    // Some go on without an open unit: one may be a loss that the team accepted.
    ...ticket.commands
      .filter(({ id }) => going.includes(id))
      .map((command) => itemOf(command, "Ainda não terminou.")),
    // What GitHub refused is over: to wait for it would keep the records open for good. So would what stopped in a repository that left the Definition.
    ...lastingEffects(ticket)
      .filter(({ refusal, nextAt }) => nextAt !== null || (refusal === null && hasSource))
      .map((effect) => ({
        subject: `${nameOf(ticket, effect)} em ${reference}`,
        cause: "O GitHub ainda não confirmou.",
        action: `${wait} Se parou: \`${commandLine(reference, "check")}\`.`,
      })),
  ];
}

/** What Administration asks before the records are closed. Reads only them. */
export const createRecordsClosure = ({
  tickets,
  records,
  works,
}: {
  readonly tickets: Pick<TicketRepository, "all">;
  readonly records: Pick<CycleRecords, "source">;
  readonly works: Pick<WorkRepository, "ofTicket">;
}): RecordsClosure => {
  function look(listed: ReturnType<TicketRepository["all"]>[number]) {
    const { id, reference: kept, source, ticket } = listed;
    const known = ticket === "damaged" ? null : ticket;
    const reference = known?.page.reference ?? kept;
    const open = known?.open ?? null;
    const born = works.ofTicket(id);
    const isBorn = open === null || born.some(({ unit }) => unit === open.unit);
    const all = isBorn ? born : [...born, { cycle: open.cycle, work: undefined }];
    const subjectOf = (cycle: number) => `Trabalho w${cycle} de ${reference}`;
    return {
      items: [
        ...all.flatMap(({ cycle, work }) => {
          const missing = work === "damaged" ? null : missingInWork(work, known);
          return missing ? { subject: subjectOf(cycle), ...missing } : [];
        }),
        ...(known ? missingInTicket(known, records.source(source) !== undefined) : []),
      ],
      damaged: [
        ...(known ? [] : [{ subject: `Ticket ${reference}`, name: reference }]),
        ...all.flatMap(({ cycle, work }) =>
          work === "damaged" ? { subject: subjectOf(cycle), name: `${reference} (w${cycle})` } : [],
        ),
      ],
    };
  }

  return {
    async check() {
      const all = tickets.all().map(look);
      const items = all.flatMap((each) => each.items);
      const damaged = all.flatMap((each) => each.damaged);
      if (items.length > 0) {
        const notRead = { cause: "O registro não pode ser lido.", action: howToRepair };
        const more = damaged.map(({ subject }) => ({ subject, ...notRead }));
        return { kind: "pending", items: [...items, ...more] };
      }
      if (damaged.length > 0) {
        const which = damaged.map(({ name }) => `O registro de ${name} não pode ser lido.`);
        return { kind: "inconclusive", reason: [...which, howToRepair].join(" ") };
      }
      // Who knows the commits is Engineering.
      return { kind: "nothing-pending", unpublished: [] };
    },
  };
};
