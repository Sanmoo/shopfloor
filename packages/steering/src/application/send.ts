import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import {
  absent,
  accepted,
  afterAbsence,
  attempted,
  type Effect,
  refused,
  stepped,
  unread,
} from "../domain/ticket/effect.ts";
import {
  bodyOf,
  confirmed,
  effectOf,
  holds,
  isOutOfSource,
  readTo,
  tryingAgain,
  withEffect,
  withoutEffect,
  withoutEffects,
} from "../domain/ticket/effects.ts";
import type { Ticket } from "../domain/ticket/ticket.ts";
import type { Refusal } from "../domain/trouble.ts";
import type { TicketRepository, Tracker, Write } from "./ports.ts";
import { readerOf, type Seen } from "./reading.ts";
import { readTicket } from "./ticket.ts";

type Absent = Extract<Seen, { kind: "absent" }>;
/** Without it, the step was taken. */
type Waited = { readonly waitSeconds: number } | void;
/** While the Installation stops. */
const untilAnotherStart = { waitSeconds: 60 };

const writeOf = (body: string | null, label: string | null): Write => {
  if (body !== null) return { kind: "comment", body };
  return label === null ? { kind: "close" } : { kind: "remove-label", label };
};

/** One step of an effect: reads what the ticket has and, if the effect is not there, sends it. */
export function createSend(deps: {
  readonly tickets: TicketRepository;
  readonly tracker: Tracker;
  readonly operatingCondition: OperatingCondition;
  /** Whether the ticket heard all that is known of the unit that it has open. */
  readonly isHeard: (unit: string) => boolean;
  /** Whether something of a Work that is over is still only in a sandbox. */
  readonly isAtRisk: (unit: string, signal: AbortSignal) => Promise<boolean>;
  readonly now: () => string;
}): (id: string, effectId: string, signal: AbortSignal) => Promise<Waited> {
  const { tickets, tracker, operatingCondition, isHeard, now } = deps;

  const isWithheld = async () =>
    (await operatingCondition.check({ act: "notify" })).kind === "withheld";

  /** What a notice says may have just changed, or its Work may be about to end. */
  const isKnown = ({ open }: Ticket, { intention }: Effect) =>
    intention.type !== "notice" || isHeard(open!.unit);

  /** What was left at risk may have been saved, or given up, before the team could read it. */
  const isDue = async (ticket: Ticket, effect: Effect, signal: AbortSignal) => {
    const { intention } = effect;
    if (!holds(ticket, effect)) return false;
    return intention.type !== "left-at-risk" || (await deps.isAtRisk(intention.unit, signal));
  };

  /** `newest`: when the newest comment that was read was written. */
  const save = (id: string, effect: Effect, newest: string | null = null) =>
    tickets.update(id, (ticket) => readTo(withEffect(ticket, effect), newest));
  const end = (id: string, effect: Effect) =>
    tickets.update(id, (ticket) => withoutEffect(ticket, effect.id));
  const finish = (id: string, effect: Effect, { comment }: Extract<Seen, { kind: "there" }>) =>
    tickets.update(id, (ticket) => confirmed(ticket, effect.id, comment));
  const endAll = (id: string) => tickets.update(id, withoutEffects);

  /** Nothing was learned, or nothing left. A limit does not take a step. */
  function giveUp(id: string, effect: Effect, why: Refusal): Waited {
    if (why.kind === "failed") {
      return save(id, stepped(effect, now(), why.notBefore));
    }
    const seconds = Temporal.Instant.from(now()).until(why.until).total("seconds");
    return { waitSeconds: Math.max(1, Math.ceil(seconds)) };
  }

  type Step = {
    readonly id: string;
    /** As it was before the readings. */
    readonly ticket: Ticket;
    readonly reader: ReturnType<typeof readerOf>;
    readonly signal: AbortSignal;
  };

  /** GitHub accepted it: only another reading confirms that. */
  async function confirmSent({ id, reader }: Step, effect: Effect, seen: Absent) {
    save(id, effect);
    const again = await reader.lookAgain(effect, seen);
    if (again.kind === "there") finish(id, effect, again);
    else save(id, stepped(effect, now()));
  }

  async function send(step: Step, effect: Effect, seen: Absent): Promise<Waited> {
    const { id, ticket, signal } = step;
    let trying: Effect | null = null;
    let wait: Waited = { waitSeconds: 1 };
    const body = bodyOf(ticket, effect);

    /** The last question. After its answer, nothing waits until the sending. */
    async function confirm() {
      if (await isWithheld()) {
        wait = untilAnotherStart;
        return false;
      }
      const current = readTicket(tickets, id);
      if (current.observations !== ticket.observations) return false;
      if (!effectOf(current, effect.id) || !holds(current, effect)) return false;
      // What it would say may have changed while the ticket was read.
      if (bodyOf(current, effect) !== body) return false;
      if (!isKnown(current, effect)) return false;
      trying = attempted(effect, now());
      save(id, trying, seen.readTo);
      return true;
    }

    const write = writeOf(body, seen.label);
    const sent = await tracker.send({ ...seen.place, write, confirm, signal });
    switch (sent.kind) {
      case "withheld":
        return wait;
      case "accepted":
        return confirmSent(step, accepted(trying!), seen);
      case "uncertain":
        return save(id, stepped(trying!, now()));
      case "refused":
        return save(id, refused(effect, sent.message, now()));
      case "limited":
      case "failed":
        // It was about to leave.
        if (trying) save(id, effect);
        return signal.aborted ? undefined : giveUp(id, effect, sent);
    }
  }

  return async (id, effectId, signal) => {
    if (await isWithheld()) return untilAnotherStart;
    const ticket = readTicket(tickets, id);
    const effect = effectOf(ticket, effectId);
    if (!effect) return undefined;
    if (isOutOfSource(ticket)) return endAll(id);
    if (!(await isDue(ticket, effect, signal))) return end(id, effect);
    // Without asking GitHub: it may take as long as a cancellation.
    if (!isKnown(ticket, effect)) return { waitSeconds: 10 };

    const reader = readerOf({ tracker, now }, id, ticket, signal);
    const seen = await reader.look(effect);
    // What a stop cut is not a failure.
    if (signal.aborted) return undefined;
    switch (seen.kind) {
      case "gone":
        return endAll(id);
      case "there":
        return finish(id, effect, seen);
      case "partial":
        return save(id, stepped({ ...effect, pass: seen.pass }, now()));
      case "limited":
      case "failed":
        return giveUp(id, unread(effect), seen);
      case "absent": {
        const next = absent(effect);
        const what = afterAbsence(next, seen.startedAt);
        if (what === "send") return send({ id, ticket, reader, signal }, next, seen);
        if (what === "end") return end(id, effect);
        return save(id, stepped(next, now()));
      }
    }
  };
}

/** A person asks for one more step of what stopped in the ticket. Whoever calls it wakes the work loop. */
export const createTryAgain =
  ({ tickets, now }: { readonly tickets: TicketRepository; readonly now: () => string }) =>
  (id: string): void =>
    tickets.update(id, (ticket) => tryingAgain(ticket, now()));
