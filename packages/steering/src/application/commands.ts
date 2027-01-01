import type { Epoch } from "@factory/administration/api/epoch";
import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { TicketCommands } from "../api/ticket-commands.ts";
import { type Reading, readCommand } from "../domain/commands/command.ts";
import type { Answer, Carried, Given, TicketAct } from "../domain/commands/given.ts";
import { nothingStopped } from "../domain/texts/check.ts";
import { formLines } from "../domain/texts/command.ts";
import { notOver, unknownWork } from "../domain/texts/discard.ts";
import { noWork, outOfRange, pendingText, type Wait } from "../domain/texts/reply.ts";
import { answered, carriedIn, given, undecided } from "../domain/ticket/commands.ts";
import { isCancellationShown } from "../domain/ticket/effects.ts";
import { shownIn } from "../domain/ticket/notices.ts";
import type { Ticket } from "../domain/ticket/ticket.ts";
import { alreadyOver } from "../domain/work/commands.ts";
import { isStill } from "../domain/work/outcome.ts";
import type { Within } from "./ask.ts";
import type { createControl } from "./control.ts";
import type { TicketRepository, WorkRepository } from "./ports.ts";
import { readTicket, ticketNamed } from "./ticket.ts";
import { readWork } from "./work-record.ts";

/** How long who gave a command waits for what comes of it. */
const mostSeconds = 20;

type Request = Parameters<TicketCommands["give"]>[0];
type Asks = Given["asks"];

function asksOf(reading: Exclude<Reading, { readonly kind: "malformed" }>): Asks {
  if (reading.kind === "out-of-range") return reading;
  const { act } = reading;
  switch (act.type) {
    case "interrupt":
    case "resume":
    case "cancel":
    case "check":
      return { kind: "read", act: { type: act.type } };
    case "limit":
    case "resume-notice":
    case "limit-notice":
    case "discard-notice":
    case "discard-work":
      return { kind: "read", act };
  }
}

/** It saves the work of an agent, or gives it up: without that, the stop would not end. Nothing else goes on. */
export function isTakenInStop({ notices }: Ticket, asks: Asks): boolean {
  if (asks.kind !== "read") return false;
  const { act } = asks;
  if (act.type === "check" || act.type === "discard-work") return true;
  return (
    (act.type === "resume-notice" || act.type === "discard-notice") &&
    notices.open.some(
      ({ number, about }) => number === act.notice && about.facts.code === "progress-at-risk",
    )
  );
}

/** What is still to be done for a command, by who carries it out. undefined: only to say what came of it. */
function leftOf(carried: Carried): string | undefined {
  if (carried.kind === "errand") return carried.tasks[0]?.kind;
  if (carried.kind === "discard-work") return "discard";
  const left = (carried.items ?? []).flatMap((item) => ("line" in item ? [] : item.kind));
  return left.find((kind) => kind === "save-after-run") ?? left[0] ?? "find";
}
/** These go on while the Installation stops. */
const goingOn: Readonly<Record<string, Wait>> = {
  "save-in-run": "saving",
  "save-after-run": "saving",
  discard: "others",
  continueFromSafePoint: "others",
  find: "others",
};
const ofGitHub = new Set(["look-again", "effect"]);
function waitFor(left: string = "others", isStopping: boolean): Wait {
  const wait = goingOn[left];
  if (wait) return wait;
  if (isStopping) return "controller";
  return ofGitHub.has(left) ? "github" : "others";
}

/** What the team gives to a ticket: read, kept in order, decided one by one, and answered. */
export function createCommands(deps: {
  /** `cli`: there is no work loop, and what a command leaves to be done waits for a Controller. */
  readonly mode: "controller" | "cli";
  readonly tickets: TicketRepository;
  readonly works: WorkRepository;
  readonly control: Pick<ReturnType<typeof createControl>, "obey">;
  readonly giveBirth: (ticket: string, unit: string) => void;
  /** Somebody has something new to do for the Work. */
  readonly wake: (unit: string) => void;
  readonly epoch: Epoch;
  readonly operatingCondition: OperatingCondition;
  readonly within: Within;
  /** Between two looks at whether a command is over. Ends early when the signal aborts. */
  readonly pause: (signal: AbortSignal) => Promise<void>;
  /** A command could not be decided. The work loop tries it again. */
  readonly onFailure: (ticket: string, command: string, error: unknown) => void;
  readonly now: () => string;
}) {
  const { mode, tickets, works, control, now } = deps;
  const isWithheld = async (act: "accept" | "observe") =>
    (await deps.operatingCondition.check({ act })).kind === "withheld";

  /** The open unit, or the last one that there was. */
  const unitOf = (id: string, { open }: Ticket): string | undefined =>
    open?.unit ?? works.ofTicket(id).at(-1)?.unit;

  function find(written: string) {
    const id = ticketNamed(tickets, written);
    if (id === undefined) return { kind: "unknown-ticket" } as const;
    const ticket = tickets.find(id)!;
    if (ticket === "damaged") return { kind: "unreadable" } as const;
    const unit = unitOf(id, ticket);
    return unit !== undefined && works.find(unit) === "damaged"
      ? ({ kind: "unreadable" } as const)
      : ({ kind: "found", id, reference: ticket.page.reference } as const);
  }

  /** Only once for each identity. */
  function take(id: string, { command, text }: Request, asks: Asks, epoch: number) {
    const at = now();
    const { id: identity, author } = command;
    const receipt = { id: identity, at, author, act: "give", input: { ticket: id, asks } };
    const isStale = Number.parseInt(identity, 10) < epoch;
    return tickets.obey<{ kind: "stale-epoch" } | { kind: "taken" }>(id, receipt, (ticket) =>
      isStale
        ? { aggregate: ticket, answer: { kind: "stale-epoch" } }
        : {
            aggregate: given(ticket, { id: identity, by: author, at, text, asks }),
            answer: { kind: "taken" },
          },
    );
  }

  /** The one of each cycle, in order. undefined: there was none, or it is still to be born. */
  const workOf = (id: string, cycle: number) => works.ofTicket(id)[cycle - 1];
  function isOfDamaged(id: string, asks: Asks): boolean {
    if (asks.kind !== "read") return false;
    const { act } = asks;
    if (act.type === "check") return works.ofTicket(id).some(({ work }) => work === "damaged");
    return act.type === "discard-work" && workOf(id, act.cycle)?.work === "damaged";
  }

  function askedOfTicket(id: string, ticket: Ticket, act: TicketAct): Answer {
    const { cycles } = ticket;
    if (act.type === "check")
      return cycles === 0
        ? nothingStopped
        : { kind: "check", items: null, isInStop: false, isTold: false };
    const { cycle, code } = act;
    if (cycles === 0) return noWork;
    if (cycle > cycles) return unknownWork(cycle, cycles);
    const unit = workOf(id, cycle)?.unit;
    const status = unit && readWork(works, unit).status;
    if (unit && status === "ended")
      return { kind: "discard-work", unit, cycle, episode: null, code };
    const notices = status === "active" ? shownIn(ticket) : [];
    const acts = notices.flatMap((notice) => notice.acts);
    return notOver(
      cycle,
      acts.filter((line) => line.endsWith(" discard")),
    );
  }

  function answerTo(id: string, ticket: Ticket, { id: command, asks }: Given): Answer {
    const { page, open } = ticket;
    if (asks.kind === "out-of-range") return outOfRange(page.reference, asks.limit, asks.form);
    const { act } = asks;
    if (act.type === "discard-work" || act.type === "check") return askedOfTicket(id, ticket, act);
    const unit = unitOf(id, ticket);
    if (unit === undefined) return noWork;
    // The last one is over: it takes nothing more, and there is nothing to record in it.
    if (open === null) return alreadyOver(readWork(works, unit), isCancellationShown(ticket, unit));
    if (works.find(unit) === undefined) deps.giveBirth(id, unit);
    return control.obey(unit, { id: command, act }, ticket);
  }

  /** With what holds at this moment. Nothing, if somebody did it meanwhile. */
  function decide(id: string, command: string): void {
    const ticket = readTicket(tickets, id);
    const found = undecided(ticket).find((each) => each.id === command);
    if (found === undefined) return;
    const answer = answerTo(id, ticket, found);
    tickets.update(id, (current) => answered(current, command, answer));
    const unit = unitOf(id, ticket);
    if (unit !== undefined) deps.wake(unit);
  }

  /** In the order in which they came. One with a defect does not hold the others. */
  function decideAll(id: string, isStopping: boolean): void {
    const ticket = readTicket(tickets, id);
    for (const { id: command, asks } of undecided(ticket))
      try {
        if (!isStopping || isTakenInStop(ticket, asks)) decide(id, command);
      } catch (error) {
        deps.onFailure(id, command, error);
      }
  }

  function waitOf(id: string, command: string, isStopping: boolean): Wait {
    if (mode === "cli") return "controller";
    const ticket = readTicket(tickets, id);
    if (undecided(ticket).some((each) => each.id === command))
      return isStopping ? "controller" : "defect";
    const carried = carriedIn(ticket, command);
    const isOfTicket = carried !== undefined && carried.kind !== "errand";
    if (isOfTicket) return waitFor(leftOf(carried), isStopping);
    const work = readWork(works, ticket.open!.unit);
    if (carried && work.status === "active") return waitFor(leftOf(carried), isStopping);
    if (!isStill(work)) return "activity";
    return isStopping ? "controller" : "github";
  }

  async function resultOf(id: string, { command, text }: Request) {
    if (mode === "controller")
      await deps.within(mostSeconds, async (late) => {
        while (!late.aborted && tickets.replyTo(command.id) === undefined) await deps.pause(late);
      });
    const isStopping = await isWithheld("observe");
    const reply = tickets.replyTo(command.id);
    if (reply) return reply;
    const wait = waitOf(id, command.id, isStopping);
    return { kind: "pending", text: pendingText(text, wait) } as const;
  }

  const ticketCommands: TicketCommands = {
    async give(request) {
      const { epoch } = await deps.epoch.current();
      const isStopping = await isWithheld("accept");
      // From here until it is decided, nothing waits.
      const found = find(request.ticket);
      if (found.kind !== "found") return found;
      const { id, reference } = found;
      const reading = readCommand(request.text);
      if (reading.kind === "malformed") return { kind: "malformed", forms: formLines(reference) };
      const asks = asksOf(reading);
      const isHeld = isStopping && !isTakenInStop(readTicket(tickets, id), asks);
      if (isHeld && !tickets.hasObeyed(request.command.id)) return { kind: "not-now" };
      if (isOfDamaged(id, asks)) return { kind: "unreadable" };
      const taken = take(id, request, asks, epoch);
      if (taken.kind !== "taken") return taken;
      decideAll(id, isStopping);
      return await resultOf(id, request);
    },
  };

  return {
    ticketCommands,
    /** What the work loop does for one that nobody decided. Answers for how long to wait while the Installation is stopping. */
    async run(id: string, command: string): Promise<{ readonly waitSeconds: number } | undefined> {
      const isStopping = await isWithheld("accept");
      const ticket = readTicket(tickets, id);
      const found = undecided(ticket).find((each) => each.id === command);
      if (found && isStopping && !isTakenInStop(ticket, found.asks)) return { waitSeconds: 60 };
      decide(id, command);
      return undefined;
    },
  };
}
