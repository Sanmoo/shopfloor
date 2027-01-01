import type { Epoch } from "@factory/administration/api/epoch";
import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { TicketCommands } from "../api/ticket-commands.ts";
import { type Reading, readCommand } from "../domain/commands/command.ts";
import type { Answer, Errand, Given, NoticeAct } from "../domain/commands/given.ts";
import { formLines } from "../domain/texts/command.ts";
import { noWork, outOfRange, pendingText, type Wait } from "../domain/texts/reply.ts";
import { answered, errandIn, given, undecided } from "../domain/ticket/commands.ts";
import { isCancellationShown } from "../domain/ticket/effects.ts";
import { referenceIn } from "../domain/ticket/reference.ts";
import type { Ticket } from "../domain/ticket/ticket.ts";
import { alreadyOver } from "../domain/work/commands.ts";
import { isStill } from "../domain/work/outcome.ts";
import type { Within } from "./ask.ts";
import type { createControl } from "./control.ts";
import type { TicketRepository, WorkRepository } from "./ports.ts";
import { readTicket } from "./ticket.ts";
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
      return { kind: "read", act: { type: act.type } };
    case "limit":
    case "resume-notice":
    case "limit-notice":
      return { kind: "read", act };
    case "check":
    case "discard-notice":
    case "discard-work":
      throw new Error(`this Release does not do ${act.type} yet`);
  }
}

/** It saves the work of an agent: that goes on while the Installation stops, and nothing else does. */
const isTakenInStop = ({ notices }: Ticket, asks: Asks): boolean =>
  asks.kind === "read" &&
  asks.act.type === "resume-notice" &&
  notices.open.some(
    ({ number, about }) =>
      number === (asks.act as NoticeAct).notice && about.facts.code === "progress-at-risk",
  );

function waitOfErrand({ tasks }: Errand, isStopping: boolean): Wait {
  const kind = tasks[0]?.kind;
  if (kind === "save-in-run" || kind === "save-after-run") return "saving";
  if (isStopping) return "controller";
  return kind === "look-again" ? "github" : "others";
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
    const place = referenceIn(written);
    const id = place?.repository && tickets.named(`${place.repository}#${place.number}`);
    if (!id) return { kind: "unknown-ticket" } as const;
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

  function answerTo(id: string, ticket: Ticket, { id: command, asks }: Given): Answer {
    const { page, open } = ticket;
    if (asks.kind === "out-of-range") return outOfRange(page.reference, asks.limit, asks.form);
    const unit = unitOf(id, ticket);
    if (unit === undefined) return noWork;
    // The last one is over: it takes nothing more, and there is nothing to record in it.
    if (open === null) return alreadyOver(readWork(works, unit), isCancellationShown(ticket, unit));
    if (works.find(unit) === undefined) deps.giveBirth(id, unit);
    return control.obey(unit, { id: command, act: asks.act }, ticket);
  }

  /** With what holds at this moment. Nothing, if somebody did it meanwhile. */
  function decide(id: string, command: string): void {
    const ticket = readTicket(tickets, id);
    const found = undecided(ticket).find((each) => each.id === command);
    if (found === undefined) return;
    const answer = answerTo(id, ticket, found);
    tickets.update(id, (current) => answered(current, command, answer));
    if (ticket.open) deps.wake(ticket.open.unit);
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
    const work = readWork(works, ticket.open!.unit);
    const errand = errandIn(ticket, command);
    if (errand && work.status === "active") return waitOfErrand(errand, isStopping);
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
