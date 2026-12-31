import type { EventAnswer, EventHead } from "./run-events.ts";
import type { Fact, RunEnd, Spent } from "./types.ts";

/**
 * The rules are the ones of run-events. For who only receives these two, the first number may be greater than 1. It is the last event of the run: its
 * stops that were still open are over with it, and nothing else says so.
 */
export type RunEndings = {
  concluded(
    event: EventHead & { readonly end: RunEnd; readonly spent: Spent },
  ): Promise<EventAnswer>;
  ended(
    event: EventHead & {
      readonly spent: Spent;
      /** The progress could not be saved: the sandbox and its allocation stay. `episode` null: a defect of the Factory; Engineering opens one. */
      readonly retained: {
        readonly allocation: string;
        readonly episode: string | null;
        readonly cause: Fact;
      } | null;
    },
  ): Promise<EventAnswer>;
};
