import type { PullRequestActs } from "@factory/engineering/api/pull-request-acts";
import type { WorkUnits } from "@factory/engineering/api/work-units";
import type { RunControl } from "@factory/execution/api/run-control";
import type { RunReserve } from "@factory/execution/api/run-reserve";
import type { RunUnits } from "@factory/execution/api/run-units";
import type { StopActs } from "@factory/execution/api/stop-acts";
import type { Slots } from "@factory/resources/api/slots";
import type { Receiver } from "../domain/work/debts.ts";
import { environmentAnswered } from "../domain/work/contest.ts";
import { notRegistered } from "../domain/work/outcome.ts";
import {
  type Due,
  dueTo,
  keyOf,
  paid,
  registered,
  runOver,
  withPullRequest,
} from "../domain/work/work.ts";
import type { Ask } from "./ask.ts";
import type { TicketRepository, WorkRepository } from "./ports.ts";
import type { createTellOutcome } from "./tell-outcome.ts";
import { readTicket, registrationOf } from "./ticket.ts";
import { readWork } from "./work-record.ts";

/** Tells each receiver what a Work owes to it, one thing at a time, until it answers. */
export function createPay({
  tickets,
  works,
  tellOutcome,
  execution: { runControl, runReserve, stopActs, runUnits },
  engineering: { workUnits, pullRequestActs },
  resources: { slots },
  ask,
}: {
  readonly tickets: TicketRepository;
  readonly works: WorkRepository;
  readonly tellOutcome: ReturnType<typeof createTellOutcome>;
  readonly execution: {
    readonly runControl: RunControl;
    readonly runReserve: RunReserve;
    readonly stopActs: StopActs;
    readonly runUnits: RunUnits;
  };
  readonly engineering: {
    readonly workUnits: WorkUnits;
    readonly pullRequestActs: PullRequestActs;
  };
  readonly resources: { readonly slots: Slots };
  readonly ask: Ask;
}) {
  async function tell(unit: string, due: Due) {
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
      case "registration": {
        const { ticket } = readWork(works, unit);
        // The ticket keeps it open until the Work ends, and that waits for this answer.
        const { binding } = readTicket(tickets, ticket).open!;
        const answer = await workUnits.register(registrationOf(unit, binding));
        if (answer.kind === "registered")
          return { kind: "has-unit", branch: answer.branch } as const;
        // Also with another content, it is there, and has to hear of the end.
        return answer.kind === "conflict"
          ? ({ kind: "has-unit", branch: null } as const)
          : ({ kind: "has-no-unit" } as const);
      }
      case "block": {
        const { block } = readWork(works, unit);
        return pullRequestActs.informWorkBlock({ unit, version: due.number, text: block! });
      }
      case "outcome":
        return { kind: "found", found: await tellOutcome.find(unit) } as const;
      case "unit-ended": {
        const { to, endedAt } = due;
        return (to === "engineering" ? workUnits : runUnits).end({ unit, endedAt });
      }
    }
  }

  const next = (unit: string, receiver: Receiver): Due | undefined =>
    dueTo(readWork(works, unit), receiver);

  return {
    /** What names the next thing to go out to a receiver. undefined: nothing is owed to it. */
    next: (unit: string, receiver: Receiver): string | undefined => {
      const due = next(unit, receiver);
      return due && keyOf(due);
    },

    /** Somebody waits for it: an agent that has to stop works, and spends, and a slot that goes back is for the next of the queue. */
    isUrgent: (unit: string, receiver: Receiver): boolean => {
      const kind = next(unit, receiver)?.kind;
      return kind === "level" || kind === "environment" || kind === "end-allocation";
    },

    pay: async (
      unit: string,
      receiver: Receiver,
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
        case "has-unit": {
          const { branch } = answer;
          works.update(unit, (work) => registered(work, branch));
          return undefined;
        }
        case "has-no-unit":
          works.update(unit, notRegistered);
          return undefined;
        case "found": {
          const { found } = answer;
          if (!tellOutcome.record(unit, found)) return { waitSeconds: 60 };
          works.update(unit, (work) => paid(withPullRequest(work, found.pullRequest), due));
          return undefined;
        }
        case "withheld":
          return isStillDue() ? { waitSeconds: 60 } : undefined;
        case "conflict":
          throw new Error(
            `${keyOf(due)} of the Work ${unit} was asked for before as something else`,
          );
        case "too-long":
        case "reserved-marker":
          throw new Error(`Engineering did not take the block of the Work ${unit}: ${answer.kind}`);
        case "invalid":
          throw new Error(`${keyOf(due)} of the Work ${unit} was refused: ${answer.reason}`);
        case "final": {
          const { outcome, spent } = answer;
          // Only what is of a run gets this answer, and nothing of it is owed to Execution any more.
          const { run } = due as Extract<Due, { readonly run: string }>;
          works.update(unit, (work) => runOver(work, run, { outcome, spent }));
          return undefined;
        }
        case "taken":
        case "not-needed": {
          const { kind } = answer;
          // Only an environment that was offered gets this answer.
          const offer = due as Extract<Due, { readonly kind: "environment" }>;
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
        // The comment stays as it was.
        case "unit-ended":
          works.update(unit, (work) => paid(work, due));
          return undefined;
      }
    },
  };
}
