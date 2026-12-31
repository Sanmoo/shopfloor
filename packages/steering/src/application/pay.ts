import type { WorkUnits } from "@factory/engineering/api/work-units";
import type { RunControl } from "@factory/execution/api/run-control";
import type { RunReserve } from "@factory/execution/api/run-reserve";
import type { RunUnits } from "@factory/execution/api/run-units";
import type { StopActs } from "@factory/execution/api/stop-acts";
import type { Slots } from "@factory/resources/api/slots";
import type { Receiver } from "../domain/work/debts.ts";
import { type Due, dueTo, keyOf, paid, runOver } from "../domain/work/work.ts";
import type { WorkRepository } from "./ports.ts";

/** The ones that somebody pays. What is owed to the ticket stays recorded: nobody writes it there yet. */
export type Payable = Exclude<Receiver, "ticket">;
export const isPayable = (receiver: Receiver): receiver is Payable => receiver !== "ticket";

/** Each one answers from its own records, at once. Who takes this long does not answer, and may not hold an agent that has to stop. */
const mostSeconds = 10;

/** The answer, or nothing as soon as `signal` aborts: nobody waits for who does not answer. */
async function unlessStopped<Answer>(
  signal: AbortSignal,
  call: () => Promise<Answer>,
): Promise<Answer | undefined> {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  const stop = () => resolve(undefined);
  signal.addEventListener("abort", stop);
  try {
    return await Promise.race([call(), promise]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

/** Tells each receiver what a Work owes to it, one thing at a time, until it answers. */
export function createPay({
  works,
  execution: { runControl, runReserve, stopActs, runUnits },
  engineering: { workUnits },
  resources: { slots },
  within,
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
  readonly within: <T>(seconds: number, work: (late: AbortSignal) => Promise<T>) => Promise<T>;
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
      case "end-allocation":
        return slots.end({ id: due.allocation, owner: { type: "work", unit } });
      case "unit-ended": {
        const { to, endedAt } = due;
        return (to === "engineering" ? workUnits : runUnits).end({ unit, endedAt });
      }
    }
  }

  function next(unit: string, receiver: Payable): Told | undefined {
    const work = works.find(unit);
    if (work === undefined || work === "damaged")
      throw new Error(`the Work ${unit} cannot be read`);
    return dueTo(work, receiver);
  }

  return {
    /** What names the next thing to go out to a receiver. undefined: nothing is owed to it. */
    next: (unit: string, receiver: Payable): string | undefined => {
      const due = next(unit, receiver);
      return due && keyOf(due);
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
        answer = await within(mostSeconds, (late) =>
          unlessStopped(signal, () => unlessStopped(late, () => tell(unit, due))),
        );
        // Asked again, it changes nothing: what was asked for before, and arrives after all, is an older version, or the same identity.
        if (answer === undefined && !signal.aborted)
          throw new Error(`${keyOf(due)} of the Work ${unit} had no answer in ${mostSeconds} s`);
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
