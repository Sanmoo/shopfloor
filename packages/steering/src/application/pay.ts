import type { WorkUnits } from "@factory/engineering/api/work-units";
import type { RunControl } from "@factory/execution/api/run-control";
import type { RunReserve } from "@factory/execution/api/run-reserve";
import type { RunUnits } from "@factory/execution/api/run-units";
import type { StopActs } from "@factory/execution/api/stop-acts";
import type { Slots } from "@factory/resources/api/slots";
import type { Receiver } from "../domain/work/debts.ts";
import { environmentAnswered } from "../domain/work/contest.ts";
import { type Due, dueTo, keyOf, paid, runOver } from "../domain/work/work.ts";
import type { Ask } from "./ask.ts";
import type { WorkRepository } from "./ports.ts";
import { readWork } from "./work-record.ts";

/** The ones that somebody pays. What is owed to the ticket stays recorded: nobody writes it there yet. */
export type Payable = Exclude<Receiver, "ticket">;
export const isPayable = (receiver: Receiver): receiver is Payable => receiver !== "ticket";

/** Tells each receiver what a Work owes to it, one thing at a time, until it answers. */
export function createPay({
  works,
  execution: { runControl, runReserve, stopActs, runUnits },
  engineering: { workUnits },
  resources: { slots },
  ask,
}: {
  readonly works: WorkRepository;
  readonly execution: {
    readonly runControl: RunControl;
    readonly runReserve: RunReserve;
    readonly stopActs: StopActs;
    readonly runUnits: RunUnits;
  };
  readonly engineering: { readonly workUnits: WorkUnits };
  readonly resources: { readonly slots: Slots };
  readonly ask: Ask;
}) {
  type Told = Extract<Due, { readonly to: Payable }>;

  async function tell(unit: string, due: Told) {
    switch (due.kind) {
      case "level":
        return runControl.setLevel({ run: due.run, version: due.version, level: due.level });
      case "reserve": {
        const { run, version, minutes, costMicroUsd } = due;
        return runReserve.set({ run, version, minutes, costMicroUsd });
      }
      case "check-again":
        return stopActs.checkAgain({ run: due.run, stop: due.stop, act: due.act });
      case "environment": {
        const { run, need, allocation } = due;
        return runControl.provideEnvironment({ run, need, allocation });
      }
      case "end-allocation":
        return slots.end({ id: due.allocation, owner: { type: "work", unit } });
      case "unit-ended": {
        const { to, endedAt } = due;
        return (to === "engineering" ? workUnits : runUnits).end({ unit, endedAt });
      }
    }
  }

  const next = (unit: string, receiver: Payable): Told | undefined =>
    dueTo(readWork(works, unit), receiver);

  return {
    /** What names the next thing to go out to a receiver. undefined: nothing is owed to it. */
    next: (unit: string, receiver: Payable): string | undefined => {
      const due = next(unit, receiver);
      return due && keyOf(due);
    },

    /** Somebody waits for it: an agent that has to stop works, and spends, and a slot that goes back is for the next of the queue. */
    isUrgent: (unit: string, receiver: Payable): boolean => {
      const kind = next(unit, receiver)?.kind;
      return kind === "level" || kind === "environment" || kind === "end-allocation";
    },

    pay: async (
      unit: string,
      receiver: Payable,
      signal: AbortSignal,
    ): Promise<{ readonly waitSeconds: number } | undefined> => {
      const due = next(unit, receiver);
      // An event may have settled it since the look that found it.
      if (due === undefined) return undefined;
      const isStillDue = () => {
        const now = next(unit, receiver);
        return now !== undefined && keyOf(now) === keyOf(due);
      };
      let answer: Awaited<ReturnType<typeof tell>> | undefined;
      try {
        // Asked again, it changes nothing: what was asked for before, and arrives after all, is an older version, or the same identity.
        answer = await ask(signal, `${keyOf(due)} of the Work ${unit}`, () => tell(unit, due));
      } catch (error) {
        // Something else took its place in the meantime, and goes out at once: nobody needs this one any more.
        if (!isStillDue()) return undefined;
        throw error;
      }
      switch (answer?.kind) {
        case undefined:
          return undefined;
        case "withheld":
          return isStillDue() ? { waitSeconds: 60 } : undefined;
        case "conflict":
          throw new Error(
            `${keyOf(due)} of the Work ${unit} was asked for before as something else`,
          );
        case "invalid":
          throw new Error(`${keyOf(due)} of the Work ${unit} was refused: ${answer.reason}`);
        case "final": {
          const { outcome, spent } = answer;
          // Only what is of a run gets this answer, and nothing of it is owed to Execution any more.
          const { run } = due as Extract<Told, { readonly run: string }>;
          works.update(unit, (work) => runOver(work, run, { outcome, spent }));
          return undefined;
        }
        case "taken":
        case "not-needed": {
          const { kind } = answer;
          // Only an environment that was offered gets this answer.
          const offer = due as Extract<Told, { readonly kind: "environment" }>;
          works.update(unit, (work) => environmentAnswered(work, offer, kind === "taken"));
          return undefined;
        }
        case "set":
        case "not-newer":
        case "done":
        case "already-resolved":
        case "not-applicable":
        case "ending":
        case "ended":
        case "recorded":
          works.update(unit, (work) => paid(work, due));
          return undefined;
      }
    },
  };
}
