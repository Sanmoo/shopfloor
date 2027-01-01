import type { SteeringFailures } from "../api/steering-failures.ts";
import { effectsShown, refOf } from "../domain/ticket/situation.ts";
import { isStuck } from "../domain/work/situation.ts";
import { failingSteps } from "./failing-steps.ts";
import { contestObject } from "./objects.ts";
import type { CycleRecords, ReadingRepository, TicketRepository, WorkRepository } from "./ports.ts";

type Listed = Awaited<ReturnType<SteeringFailures["list"]>>;

/** What stopped, in every ticket that the Factory ever saw: an effect may stop after the unit ended, and a damaged record stays so. */
export const createSteeringFailures = ({
  tickets,
  records,
  works,
  readings,
  failures,
  now,
}: {
  readonly tickets: Pick<TicketRepository, "all">;
  readonly records: Pick<CycleRecords, "source">;
  readonly works: Pick<WorkRepository, "ofTicket">;
  readonly readings: Pick<ReadingRepository, "find">;
  /** The ones of the work loop. */
  readonly failures: () => Listed["failures"];
  readonly now: () => string;
}): SteeringFailures => ({
  async list() {
    const broken = failures();
    // To ask for a slot stops the whole queue, and its cause is one: it is said once, and not in each Work.
    const ofWorks = broken.filter(({ object }) => object !== contestObject);
    const steps: Listed["steps"][number][] = [];
    const effects: Listed["effects"][number][] = [];
    const unreadable: Listed["unreadable"][number][] = [];
    for (const { id, reference, source, ticket } of tickets.all()) {
      const all = works.ofTicket(id);
      if (ticket === "damaged") {
        const units = all.map(({ unit }) => unit);
        unreadable.push({ what: `o Ticket \`${reference}\``, id, units });
      } else {
        // In a repository that left the Definition, nobody tries again what stopped.
        const isRead = records.source(source) !== undefined;
        const stopped = effectsShown(ticket, false).filter(
          ({ nextAt }) => nextAt === null && isRead,
        );
        effects.push(...stopped.map((effect) => ({ ...effect, ticket: refOf(id, ticket) })));
      }
      for (const { unit, cycle, work } of all) {
        const name = `Trabalho w${cycle} de \`${reference}\``;
        if (work === "damaged") unreadable.push({ what: `o ${name}`, id: unit, units: [unit] });
        else if (ticket !== "damaged")
          for (const failing of failingSteps(unit, work, ofWorks, now()).filter(isStuck)) {
            const { step, since, fact } = failing;
            steps.push({ ticket: refOf(id, ticket), unit, step, since, fact });
          }
        // Nobody uses the ones of a Work that is over.
        const isOver = work !== "damaged" && work.status === "ended";
        if (!isOver && readings.find(unit) === "damaged")
          unreadable.push({ what: `as leituras do ${name}`, id: unit, units: [unit] });
      }
    }
    return { kind: "read", failures: broken, steps, effects, unreadable };
  },
});
