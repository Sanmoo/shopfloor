import type { Stop } from "./types.ts";

/**
 * Each function is one event, delivered in order of `number` within a run, one at a time, and called again until answered, also after a crash.
 * Record what follows from it before answering, and recognize a repetition by `run` and `number`. Shares the numbers with run-endings.
 */
export type EventHead = {
  readonly unit: string;
  readonly run: string;
  readonly number: number;
  readonly at: string;
};
export type EventAnswer = { readonly kind: "recorded" };

export type RunEvents = {
  /**
   * Again, with the same `stop.stop` and another `number`, each time that what the stop says changes: a cause entered it, changed or went out. It takes
   * the place of what was known of that stop. Only how many times a defect repeated never comes again.
   */
  stopOpened(event: EventHead & { readonly stop: Stop }): Promise<EventAnswer>;
  /** By an act, by an answer of Engineering, because the queue changed or at the start of the Controller. */
  stopResolved(event: EventHead & { readonly stop: string }): Promise<EventAnswer>;
  environmentNeeded(event: EventHead & { readonly need: string }): Promise<EventAnswer>;
  /** The allocation is not of the run any more: end it. */
  environmentReleased(event: EventHead & { readonly allocation: string }): Promise<EventAnswer>;
};
