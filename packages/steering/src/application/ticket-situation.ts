import type { Act, OperatingCondition } from "@factory/administration/api/operating-condition";
import type { KnownTicket, TicketSituation } from "../api/ticket-situation.ts";
import { type Cycle, readAtOf, readingOf, sourceShown } from "../domain/cycle.ts";
import { labelOf, nameOf, type Source, sourceOf } from "../domain/source.ts";
import { isStoppingFact } from "../domain/texts/situation.ts";
import { asksNow } from "../domain/ticket/entry.ts";
import { type Authorization, authorizationOf, outOfSource } from "../domain/ticket/observation.ts";
import {
  commandShown,
  effectsShown,
  noticesTold,
  type Takes,
  refOf,
} from "../domain/ticket/situation.ts";
import type { Ticket } from "../domain/ticket/ticket.ts";
import { outcomeShown } from "../domain/work/situation.ts";
import type { createControl } from "./control.ts";
import type { CycleRecords, TicketRepository, WorkRepository } from "./ports.ts";
import { authorizationIn } from "./standing.ts";
import { takesOf } from "./takes.ts";
import { ticketNamed } from "./ticket.ts";

const mostCommands = 20;

/** What the Factory knows of a ticket, only from the records. */
export function createTicketSituation(deps: {
  readonly tickets: TicketRepository;
  readonly records: CycleRecords;
  readonly works: WorkRepository;
  readonly control: Pick<ReturnType<typeof createControl>, "foresee">;
  readonly operatingCondition: OperatingCondition;
}): TicketSituation {
  const { tickets, records, works } = deps;
  const isWithheld = async (act: Act) =>
    (await deps.operatingCondition.check({ act })).kind === "withheld";

  /** What the team calls the source of a ticket: without it, the repository. */
  const sourceNamed = (source: Source | undefined, reference: string): string =>
    source ? nameOf(source) : reference.slice(0, reference.lastIndexOf("#"));

  function readingIn(id: string, ticket: Ticket, cycle: Cycle): Authorization {
    if (ticket.open) return authorizationIn(records, id, ticket, ticket.open);
    const label = labelOf(records.sources(), ticket.source);
    if (label === null) return { state: "withdrawn", fact: outOfSource };
    return authorizationOf(readingOf(id, ticket, cycle, records.source(ticket.source)), label);
  }

  function cyclesOf(id: string, { open }: Ticket): KnownTicket["cycles"] {
    const born = works.ofTicket(id).map(({ unit, cycle, work }) => {
      const known = work === "damaged" ? null : work;
      const outcome = known && outcomeShown(known);
      return { cycle, unit, outcome: outcome && outcome.kind, endedAt: known && known.endedAt };
    });
    // Its Work is about to be born.
    return open === null || born.some(({ unit }) => unit === open.unit)
      ? born
      : [...born, { cycle: open.cycle, unit: open.unit, outcome: null, endedAt: null }];
  }

  /** Of the open unit. Nobody can give anything to a Work that cannot be read. */
  function takesIn(ticket: Ticket, isHeld: boolean): Takes {
    const unit = ticket.open?.unit ?? "";
    const work = works.find(unit);
    return typeof work === "object"
      ? takesOf(deps.control, { unit, work, ticket }, isHeld)
      : () => false;
  }

  return {
    async read({ ticket: written }) {
      const isHeld = await isWithheld("accept");
      const isSilent = await isWithheld("notify");
      const id = ticketNamed(tickets, written) ?? written;
      const ticket = tickets.find(id);
      if (ticket === undefined) return { kind: "unknown" };
      if (ticket === "damaged") return { kind: "unreadable" };
      const { page, open } = ticket;
      const cycle = records.cycle();
      const source = records.source(ticket.source);
      const { refusals, waits } = ticket.evaluation ?? { refusals: [], waits: null };
      // What was refused does not enter for that reason, whatever the Installation does.
      const isHeldOut = isHeld && asksNow(ticket) && refusals.length === 0;
      return {
        kind: "known",
        ticket: refOf(id, ticket),
        source: sourceNamed(source, page.reference),
        observedAt: readAtOf(id, ticket, cycle, source),
        reading: readingIn(id, ticket, cycle),
        openUnit: open && open.unit,
        cycles: cyclesOf(id, ticket),
        refusals,
        waitsToEnter: isHeldOut ? isStoppingFact : waits,
        notices: noticesTold(ticket, takesIn(ticket, isHeld)),
        commands: tickets.lastCommands(id, ticket.commands, mostCommands).map(commandShown),
        effects: effectsShown(ticket, isSilent),
      };
    },

    async list({ source: wanted }) {
      const cycle = records.cycle();
      const sources = records.sources();
      const isWanted = (name: string) => wanted === null || name === wanted;
      return {
        kind: "read",
        sources: sources
          .map((source) => sourceShown(source, cycle))
          .filter(({ source }) => isWanted(source)),
        tickets: tickets
          .listed()
          .filter(({ source, reference }) =>
            isWanted(sourceNamed(sourceOf(sources, source), reference)),
          )
          .map(({ id, reference, ticket }) => {
            if (ticket === "damaged") return { id, reference, unreadable: true };
            const { open, evaluation } = ticket;
            return {
              ticket: refOf(id, ticket),
              refusals: evaluation?.refusals ?? [],
              open: open && { unit: open.unit, cycle: open.cycle },
            };
          }),
      };
    },
  };
}
