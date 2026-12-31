import type { WorkRepository } from "../../src/application/ports.ts";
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
    owing() {
      reach(writes);
      return [...works].flatMap(([unit, work]) => {
        const receivers = owedReceivers(work);
        return receivers.length > 0 ? { unit, receivers } : [];
      });
    },
    toBeBorn() {
      reach(writes);
      return [...tickets].flatMap(([ticket, { open }]) =>
        open === null || works.has(open.unit) ? [] : { ticket, unit: open.unit },
      );
    },
  };
}
