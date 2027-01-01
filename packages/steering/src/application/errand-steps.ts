import type { Errand, Given, Loss, Reply } from "../domain/commands/given.ts";
import { afterwardsRefused } from "../domain/texts/notice-reply.ts";
import { answered, errandIn } from "../domain/ticket/commands.ts";
import type { TicketRepository } from "./ports.ts";
import { readTicket } from "./ticket.ts";

export const secondsBetweenLooks = 10;
export type Waited = { readonly waitSeconds: number } | undefined;
/** A command that others have to carry out, as it was when somebody looked. */
export type Place = {
  /** Of the ticket. */
  readonly id: string;
  readonly unit: string;
  readonly command: Given;
  readonly errand: Errand;
};

/** How the first task of a command goes on, or ends. Nothing changes if the Work ended meanwhile: who gave the command already has its answer. */
export function createSteps({
  tickets,
  wake,
  now,
}: {
  readonly tickets: TicketRepository;
  readonly wake: (unit: string) => void;
  readonly now: () => string;
}) {
  function record({ id, command }: Place, next: (errand: Errand) => Errand | Reply): void {
    tickets.update(id, (ticket) => {
      const errand = errandIn(ticket, command.id);
      return errand ? answered(ticket, command.id, next(errand)) : ticket;
    });
  }
  /** The team accepted it, and Engineering has it. */
  function lose(place: Place, loss: Loss): undefined {
    record(place, (errand) => ({ ...errand, tasks: errand.tasks.slice(1), loss }));
    wake(place.unit);
  }
  /** `text`: what changed, or null. */
  function finish(place: Place, text: string | null, hadEffect = true): undefined {
    record(place, (errand) => ({
      ...errand,
      tasks: errand.tasks.slice(1),
      before: null,
      hadEffect: errand.hadEffect || hadEffect,
      done: text === null ? errand.done : [...errand.done, text],
    }));
    // The ticket has to hear what came of it.
    wake(place.unit);
  }
  return {
    record,
    /** What comes of it is said later, by another look. */
    askedNow: (place: Place): Waited => {
      record(place, (errand) => ({ ...errand, before: { ...errand.before!, askedAt: now() } }));
      return { waitSeconds: secondsBetweenLooks };
    },
    finish,
    lose,
    /** It was over already, and not because of this. */
    pass: (place: Place): undefined => finish(place, null, false),
    refuse: (place: Place, reply: Reply): undefined => {
      record(place, (errand) => afterwardsRefused(reply, errand));
    },
    /** Whether the ticket goes on saying what the command is about. */
    isOpen: ({ id, errand }: Place): boolean =>
      readTicket(tickets, id).notices.open.some(({ number }) => number === errand.notice),
  };
}
export type Steps = ReturnType<typeof createSteps>;
