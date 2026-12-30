import { nextCycle, shortestCadence } from "../domain/cycle.ts";
import { agendaOf } from "../domain/ticket/effects.ts";
import { followed } from "../domain/ticket/ticket.ts";
import type { CycleRecords, TicketRepository } from "./ports.ts";
import { readTicket } from "./ticket.ts";

const cycleObject = "github-cycle";
const ofTicket = "ticket/";
const ofEffects = "ticket-effects/";
type Waited = Promise<{ readonly waitSeconds: number } | void>;

/** What is pending, for the work loop. */
export function createWork(deps: {
  readonly tickets: TicketRepository;
  readonly records: CycleRecords;
  readonly observe: (signal: AbortSignal) => Waited;
  readonly send: (id: string, effect: string, signal: AbortSignal) => Waited;
}) {
  const { tickets, records, observe, send } = deps;

  function planCycle(now: Temporal.Instant) {
    const cycle = records.cycle();
    // The cadence of now may be any other: `observe` asks for it, and waits.
    const next = nextCycle(cycle, shortestCadence, now.toString({ fractionalSecondDigits: 3 }));
    if (next !== null) return { due: [], next: Temporal.Instant.from(next) };
    return { due: [{ name: "observe", mark: cycle.startedAt ?? "first", run: observe }] };
  }

  /** Each effect by its name: one that waits or fails does not hold the others. One object, because only one writes at a time in a ticket. */
  function planEffects(id: string, now: Temporal.Instant) {
    const instant = now.toString({ fractionalSecondDigits: 3 });
    const { due: effects, next } = agendaOf(readTicket(tickets, id), instant);
    const due = effects.map(({ id: effect, steps }) => ({
      name: `send ${effect}`,
      mark: String(steps),
      run: (signal: AbortSignal) => send(id, effect, signal),
    }));
    return next === null ? { due } : { due, next: Temporal.Instant.from(next) };
  }

  return {
    objects: () => [
      cycleObject,
      ...tickets.owing().map(({ id }) => `${ofTicket}${id}`),
      ...tickets.withEffects().map((id) => `${ofEffects}${id}`),
    ],

    plan(object: string, now: Temporal.Instant) {
      if (object === cycleObject) return planCycle(now);
      if (object.startsWith(ofEffects)) return planEffects(object.slice(ofEffects.length), now);
      const id = object.slice(ofTicket.length);
      const { observations } = tickets.owing().find((ticket) => ticket.id === id)!;
      const run = async () => tickets.update(id, followed);
      return { due: [{ name: "follow", mark: String(observations), run }] };
    },
  };
}
