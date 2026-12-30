import type { TechnicalRecords } from "../../src/application/ports.ts";
import { firstLevel, type LevelOrder, type ReserveOrder } from "../../src/domain/orders.ts";
import { reach, type Writes } from "./writes.ts";

/** A small database. `units`: when each one ended. */
export type Kept = {
  readonly levels: Map<string, LevelOrder>;
  readonly reserves: Map<string, ReserveOrder>;
  readonly units: Map<string, string>;
};

export function recordsInMemory(kept: Kept, writes: Writes): TechnicalRecords {
  function write(change: () => void) {
    reach(writes);
    change();
    writes.done += 1;
  }
  return {
    earlyLevel(run) {
      reach(writes);
      return kept.levels.get(run) ?? firstLevel;
    },
    keepEarlyLevel: (run, order) => write(() => kept.levels.set(run, order)),
    earlyReserve(run) {
      reach(writes);
      return kept.reserves.get(run);
    },
    keepEarlyReserve: (run, order) => write(() => kept.reserves.set(run, order)),
    endUnit: (unit, endedAt) =>
      write(() => {
        if (!kept.units.has(unit)) kept.units.set(unit, endedAt);
      }),
  };
}
