import type { LevelOrder, ReserveOrder } from "../domain/orders.ts";
import type { Restriction } from "../domain/recording.ts";
import type { Run } from "../domain/run.ts";

export type RunRepository = {
  /** Throws when the record is damaged. */
  find(run: string): Run | undefined;
  /** The run of the unit that is not final, also when its record is damaged. */
  openOf(unit: string): string | undefined;
  /** Throws if the run exists, or if the unit has another one that is not final. */
  create(run: string, first: Run): void;
  /** Throws if the run does not exist. `restriction`: read in the same transaction. */
  update(run: string, decide: (current: Run, restriction: Restriction) => Run): void;
};

/** What belongs to no run. Each function that writes is one transaction. */
export type TechnicalRecords = {
  /** The level set for a run that did not start yet. */
  earlyLevel(run: string): LevelOrder;
  /** Takes the place of the last one. */
  keepEarlyLevel(run: string, order: LevelOrder): void;
  /** The reserve set for a run that did not start yet. */
  earlyReserve(run: string): ReserveOrder | undefined;
  /** Takes the place of the last one. */
  keepEarlyReserve(run: string, order: ReserveOrder): void;
  /** The first instant stays. */
  endUnit(unit: string, endedAt: string): void;
};
