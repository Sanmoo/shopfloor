import type { ObservedIntegration } from "@factory/engineering/api/observed-integration";
import type { RunEndings } from "@factory/execution/api/run-endings";
import type { RunEvents } from "@factory/execution/api/run-events";
import {
  environmentNeeded,
  environmentReleased,
  runEnded,
  stopOpened,
  stopResolved,
} from "../domain/work/events.ts";
import { mergeSeen } from "../domain/work/outcome.ts";
import type { Work } from "../domain/work/work.ts";
import type { createControl } from "./control.ts";
import type { WorkRepository } from "./ports.ts";

/**
 * What Execution and Engineering tell. Each event is a fact: it is taken also while the Installation stops. Everything that follows from it is
 * recorded before the answer, in one transaction; if it cannot be, this throws, and the event comes again.
 */
export function createListening({
  works,
  control: { withBlock },
  wake,
  now,
}: {
  readonly works: WorkRepository;
  readonly control: Pick<ReturnType<typeof createControl>, "withBlock">;
  /** Somebody may have to hear of it. */
  readonly wake: (unit: string) => void;
  readonly now: () => string;
}): {
  readonly runEvents: RunEvents;
  readonly runEndings: RunEndings;
  readonly observedIntegration: ObservedIntegration;
} {
  function record(unit: string, change: (work: Work) => Work) {
    works.update(unit, change);
    wake(unit);
    return { kind: "recorded" } as const;
  }
  return {
    runEvents: {
      stopOpened: async ({ unit, stop, ...head }) =>
        record(unit, (work) => stopOpened(work, head, stop)),
      stopResolved: async ({ unit, stop, ...head }) =>
        record(unit, (work) => stopResolved(work, head, stop)),
      environmentNeeded: async ({ unit, need, ...head }) =>
        record(unit, (work) => environmentNeeded(work, head, need)),
      environmentReleased: async ({ unit, allocation, ...head }) =>
        record(unit, (work) => environmentReleased(work, head, allocation)),
    },
    runEndings: {
      concluded: async ({ unit, end, spent, ...head }) =>
        record(unit, (work) => runEnded(work, head, { outcome: "concluded", spent }, { end })),
      ended: async ({ unit, retained, spent, ...head }) =>
        record(unit, (work) => runEnded(work, head, { outcome: "ended", spent }, { retained })),
    },
    observedIntegration: {
      integrated: async ({ unit, pullRequest }) =>
        record(unit, (work) => withBlock(mergeSeen(work, { pullRequest, branch: null }, now()))),
      integratedElsewhere: async ({ unit, pullRequest, branch }) =>
        record(unit, (work) => mergeSeen(work, { pullRequest, branch }, now())),
    },
  };
}
