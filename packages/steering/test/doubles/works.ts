import type { WorkRepository } from "../../src/application/ports.ts";
import { isContesting } from "../../src/domain/work/contest.ts";
import { awaitsReading, isRetaining } from "../../src/domain/work/outcome.ts";
import { owedReceivers, type Work } from "../../src/domain/work/work.ts";
import type { Kept } from "./records.ts";
import { reach, type Writes } from "./writes.ts";

/** The Works over the same small database as the tickets. */
export function worksInMemory(kept: Kept, writes: Writes): WorkRepository {
  const { works, tickets, damaged } = kept;
  const save = (unit: string, work: Work) => {
    works.set(unit, work);
    writes.done += 1;
  };
  return {
    find(unit) {
      reach(writes);
      return damaged.has(`work/${unit}`) ? "damaged" : works.get(unit);
    },
    create(unit, work) {
      reach(writes);
      const isTaken = ({ ticket, cycle }: Work) => ticket === work.ticket && cycle === work.cycle;
      if (works.has(unit) || [...works.values()].some(isTaken))
        throw new Error(`${unit} already exists`);
      save(unit, work);
    },
    update(unit, decide) {
      reach(writes);
      const work = works.get(unit);
      if (work === undefined || damaged.has(`work/${unit}`))
        throw new Error(`the Work ${unit} cannot be read`);
      save(unit, decide(work));
    },
    going() {
      reach(writes);
      return [...works].filter(([, { status }]) => status !== "ended").map(([unit]) => unit);
    },
    ofTicket(ticket) {
      reach(writes);
      return [...works]
        .filter(([, work]) => work.ticket === ticket)
        .toSorted(([, one], [, other]) => one.cycle - other.cycle)
        .map(([unit, work]) => ({
          unit,
          cycle: work.cycle,
          work: damaged.has(`work/${unit}`) ? "damaged" : work,
        }));
    },
    listed(which, limit) {
      reach(writes);
      const isMeant = (work: Work) =>
        (work.status === "ended") === (which === "ended") ||
        (which === "may-need-person" && isRetaining(work));
      const endOf = ({ endedAt }: Work) => endedAt ?? "";
      return [...works]
        .filter(([, work]) => isMeant(work))
        .toSorted(([, one], [, other]) =>
          which === "ended"
            ? endOf(other).localeCompare(endOf(one))
            : one.sequence - other.sequence,
        )
        .slice(0, limit ?? undefined)
        .map(([unit, work]) => ({ unit, work: damaged.has(`work/${unit}`) ? "damaged" : work }));
    },
    awaitingReading() {
      reach(writes);
      return [...works]
        .filter(([, work]) => awaitsReading(work))
        .map(([unit, { ticket }]) => ({ unit, ticket }));
    },
    owing() {
      reach(writes);
      return [...works].flatMap(([unit, work]) => {
        const receivers = owedReceivers(work);
        return receivers.length > 0 ? { unit, receivers } : [];
      });
    },
    contesting() {
      reach(writes);
      return [...works]
        .filter(([, work]) => isContesting(work))
        .toSorted(([, one], [, other]) => one.sequence - other.sequence)
        .map(([unit]) => unit);
    },
    starting() {
      reach(writes);
      return [...works].flatMap(([unit, { start }]) => (start ? { unit, run: start.run } : []));
    },
    toBeBorn() {
      reach(writes);
      return [...tickets].flatMap(([ticket, { open }]) =>
        open === null || works.has(open.unit) ? [] : { ticket, unit: open.unit },
      );
    },
  };
}
