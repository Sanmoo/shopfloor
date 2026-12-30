import type { LevelOrder, ReserveOrder } from "../domain/orders.ts";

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
