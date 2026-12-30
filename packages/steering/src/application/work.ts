import { nextCycle, shortestCadence } from "../domain/cycle.ts";
import { followed } from "../domain/ticket/ticket.ts";
import type { CycleRecords, TicketRepository } from "./ports.ts";

const cycleObject = "github-cycle";
const ofTicket = "ticket/";

/** What is pending, for the work loop. */
export function createWork(deps: {
  readonly tickets: TicketRepository;
  readonly records: CycleRecords;
  readonly observe: (signal: AbortSignal) => Promise<{ readonly waitSeconds: number } | undefined>;
}) {
  const { tickets, records, observe } = deps;

  function planCycle(now: Temporal.Instant) {
    const cycle = records.cycle();
    // The cadence of now may be any other: `observe` asks for it, and waits.
    const next = nextCycle(cycle, shortestCadence, now.toString({ fractionalSecondDigits: 3 }));
    if (next !== null) return { due: [], next: Temporal.Instant.from(next) };
    return { due: [{ name: "observe", mark: cycle.startedAt ?? "first", run: observe }] };
  }

  return {
    objects: () => [cycleObject, ...tickets.owing().map(({ id }) => `${ofTicket}${id}`)],

    plan(object: string, now: Temporal.Instant) {
      if (object === cycleObject) return planCycle(now);
      const id = object.slice(ofTicket.length);
      const { observations } = tickets.owing().find((ticket) => ticket.id === id)!;
      const run = async () => tickets.update(id, followed);
      return { due: [{ name: "follow", mark: String(observations), run }] };
    },
  };
}
