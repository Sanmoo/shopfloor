import type { RunRepository, TechnicalRecords } from "../../src/application/ports.ts";
import { firstLevel, type LevelOrder, type ReserveOrder } from "../../src/domain/orders.ts";
import type { Run } from "../../src/domain/run.ts";
import { reach, type Writes } from "./writes.ts";

/** A small database. `units`: when each one ended. */
export type Kept = {
  readonly runs: Map<string, Run>;
  readonly levels: Map<string, LevelOrder>;
  readonly reserves: Map<string, ReserveOrder>;
  readonly units: Map<string, string>;
};

export const nothing = (): Kept => ({
  runs: new Map(),
  levels: new Map(),
  reserves: new Map(),
  units: new Map(),
});

export function recordsInMemory(
  kept: Kept,
  writes: Writes,
): { readonly runs: RunRepository; readonly records: TechnicalRecords } {
  function write(change: () => void) {
    reach(writes);
    change();
    writes.done += 1;
  }
  const openOf = (unit: string) =>
    kept.runs.values().find(({ request, outcome }) => request.unit === unit && outcome === null)
      ?.request.run;
  const runs: RunRepository = {
    find(run) {
      reach(writes);
      return kept.runs.get(run);
    },
    openOf(unit) {
      reach(writes);
      return openOf(unit);
    },
    create: (run, first) =>
      write(() => {
        if (kept.runs.has(run) || openOf(first.request.unit) !== undefined)
          throw new Error(`${run} already exists, or its unit is taken`);
        kept.runs.set(run, first);
      }),
    update: (run, decide) =>
      write(() => {
        const current = kept.runs.get(run);
        if (current === undefined) throw new Error(`${run} does not exist`);
        kept.runs.set(run, decide(current, { start: false, finish: false }));
      }),
  };
  const records: TechnicalRecords = {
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
  return { runs, records };
}
