import type { ChangeSituation } from "@factory/engineering/api/change-situation";
import type { PreservationRisk } from "@factory/engineering/api/preservation-risk";
import type { Written } from "../domain/commands/command.ts";
import type { Given, Loss, Reply, WorkDiscard } from "../domain/commands/given.ts";
import { commandLine } from "../domain/texts/command.ts";
import { nothingAtRisk, wasDiscardedAfterEnd } from "../domain/texts/discard.ts";
import { answered } from "../domain/ticket/commands.ts";
import {
  type AtRisk,
  discarding,
  lossOf,
  refusalFor,
  type Sha256,
  withoutDiscard,
} from "../domain/work/discard.ts";
import { goesOnAfter } from "../domain/work/errand.ts";
import type { Ask } from "./ask.ts";
import type { Place, Steps, Waited } from "./errand-steps.ts";
import type { TicketRepository, WorkRepository } from "./ports.ts";
import { readTicket } from "./ticket.ts";
import { changeWork, readWork } from "./work-record.ts";

type Asked = {
  /** Of the ticket. */
  readonly id: string;
  readonly unit: string;
  readonly episode: string;
  readonly command: Given;
  readonly code: string | null;
  /** What asks for the same, without the code. */
  readonly form: Written<"aN discard" | "wN discard">;
  /** The run waits for this, and then goes on. */
  readonly goesOn: boolean;
};

/** Gives up what could not be saved, and only what the team saw. */
export function createDiscard({
  tickets,
  works,
  engineering: { preservationRisk, changeSituation },
  steps,
  sha256,
  ask,
  now,
}: {
  readonly tickets: TicketRepository;
  readonly works: WorkRepository;
  readonly engineering: {
    readonly preservationRisk: PreservationRisk;
    readonly changeSituation: ChangeSituation;
  };
  readonly steps: Steps;
  readonly sha256: Sha256;
  readonly ask: Ask;
  readonly now: () => string;
}) {
  /** What the command already recorded, before a fall. */
  const keptBy = (unit: string, act: string) =>
    readWork(works, unit).discards.find((each) => each.act === act);

  /** Why nothing is given up. null: it is recorded that the team accepts to lose this. */
  function accept({ id, unit, command, code, form, goesOn }: Asked, risk: AtRisk): Reply | null {
    const { reference } = readTicket(tickets, id).page;
    const lineWith = (each: string) => commandLine(reference, `${form} ${each}`);
    const refusal = refusalFor(risk, code, { lineWith, goesOn, sha256 });
    if (refusal) return refusal;
    const { id: act, by } = command;
    const { episode } = risk;
    const discard = { act, episode, by, at: now(), loss: lossOf(risk) };
    if (!keptBy(unit, act)) works.update(unit, (work) => discarding(work, discard));
    return null;
  }

  /** undefined: the Controller is stopping. */
  async function giveUp(asked: Asked, signal: AbortSignal): Promise<Reply | Loss | undefined> {
    const { unit, episode, command } = asked;
    const { id: act } = command;
    const what = `the discard ${act} of the episode ${episode}`;
    const refuse = (reply: Reply): Reply => {
      changeWork(works, unit, (work) => withoutDiscard(work, act));
      return reply;
    };
    const risk = await ask(signal, what, () => preservationRisk.read({ unit, episode }));
    // From here until Engineering is told, nothing waits: what is lost is what was just read.
    if (risk === undefined) return undefined;
    if (risk.kind === "open") {
      const refusal = accept(asked, { ...risk, episode });
      if (refusal) return refuse(refusal);
    }
    // One that is closed may have been closed by this, before a fall: only Engineering knows.
    if (risk.kind === "closed" && !keptBy(unit, act)) return nothingAtRisk;
    const answer = await ask(signal, what, () =>
      preservationRisk.discarded({ unit, episode, act }),
    );
    switch (answer?.kind) {
      case undefined:
        return undefined;
      case "recorded":
        return keptBy(unit, act)!.loss;
      case "already-closed":
        return refuse(nothingAtRisk);
      case "unknown-episode":
        throw new Error(`Engineering does not know ${what}`);
    }
  }

  return {
    /** What a notice says that may be lost. */
    async ofNotice(
      place: Place,
      { episode, code }: { readonly episode: string; readonly code: string | null },
      signal: AbortSignal,
    ): Promise<Waited> {
      const { unit, errand } = place;
      const form = `a${errand.notice} discard` as const;
      const goesOn = goesOnAfter(readWork(works, unit), errand);
      const came = await giveUp({ ...place, episode, code, form, goesOn }, signal);
      if (came === undefined) return undefined;
      if ("kind" in came) return steps.refuse(place, came);
      return steps.lose(place, came);
    },

    /** What a Work that is over still has in a sandbox. */
    async ofWork(
      id: string,
      command: Given,
      { unit, cycle, code, ...asked }: WorkDiscard,
      signal: AbortSignal,
    ): Promise<Waited> {
      const change = await ask(signal, `the situation of the unit ${unit}`, () =>
        changeSituation.read({ unit }),
      );
      if (change === undefined) return undefined;
      if (change.kind === "unreadable") return { waitSeconds: 60 };
      const open = change.kind === "known" ? change.episodes.map(({ episode }) => episode) : [];
      const episode = asked.episode ?? keptBy(unit, command.id)?.episode ?? open[0];
      const form = `w${cycle} discard` as const;
      const came =
        episode === undefined
          ? nothingAtRisk
          : await giveUp({ id, unit, episode, command, code, form, goesOn: false }, signal);
      if (came === undefined) return undefined;
      const reply = "kind" in came ? came : wasDiscardedAfterEnd(cycle, came);
      tickets.update(id, (ticket) => answered(ticket, command.id, reply));
      return undefined;
    },
  };
}
