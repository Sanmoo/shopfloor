import { internalFailure } from "@factory/shared/retry";
import type { RunEndings } from "../api/run-endings.ts";
import type { RunEvents } from "../api/run-events.ts";
import { type Consumer, confirmed, nextOwed } from "../domain/events.ts";
import type { Run } from "../domain/run.ts";
import { objectOfInvocation, type Operation } from "./cease.ts";
import { objectOfRun } from "./leave.ts";
import { endingWith, unlessStopped } from "./pass.ts";
import type { AgentFolders, RunRepository } from "./ports.ts";
import { objectOfOccurrence } from "./work.ts";

const consumers: readonly Consumer[] = ["steering", "engineering"];
export const objectOfEvents = (run: string, consumer: Consumer): string =>
  `events/${run}/${consumer}`;

/** Everything that the loop may have been asked for because of the run. */
const objectsOf = (id: string, { occurrences, invocations }: Run) => [
  objectOfRun(id),
  ...occurrences.map(({ position }) => objectOfOccurrence(id, position)),
  ...invocations.map((invocation) => objectOfInvocation(invocation.id)),
  ...consumers.map((consumer) => objectOfEvents(id, consumer)),
];

/**
 * Tells each consumer what it has to know of each run, one event at a time, and the next one only after it answers. Who does not answer holds nobody
 * else. After the last one of a run that is over, nothing of it is left but its record and its sessions.
 */
export function createDeliver({
  runs,
  folders,
  runEvents: { steering },
  runEndings,
}: {
  readonly runs: RunRepository;
  readonly folders: AgentFolders;
  readonly runEvents: { readonly steering: RunEvents };
  readonly runEndings: Readonly<Record<Consumer, RunEndings>>;
}): {
  readonly objects: () => readonly string[];
  readonly plan: (object: string) => { readonly due: readonly Operation[] };
} {
  const due = () =>
    runs.owing().flatMap((found) => {
      // A damaged record holds only its own run.
      if (!("run" in found)) return [];
      const { id, run } = found;
      return consumers.flatMap((consumer) => {
        const event = nextOwed(run, consumer);
        return event ? [{ object: objectOfEvents(id, consumer), id, run, consumer, event }] : [];
      });
    });

  function tell({ id, run, consumer, event }: ReturnType<typeof due>[number]) {
    const { number, at } = event;
    const head = { unit: run.request.unit, run: id, number, at };
    switch (event.kind) {
      case "stop-opened":
        return steering.stopOpened({ ...head, stop: event.stop });
      case "stop-resolved":
        return steering.stopResolved({ ...head, stop: event.stop });
      case "environment-needed":
        return steering.environmentNeeded({ ...head, need: event.need });
      case "environment-released":
        return steering.environmentReleased({ ...head, allocation: event.allocation });
      case "concluded":
        return runEndings[consumer].concluded({ ...head, end: event.end, spent: event.spent });
      case "ended":
        return runEndings[consumer].ended({
          ...head,
          spent: event.spent,
          retained: event.retained,
        });
    }
  }

  return {
    objects: () => due().map(({ object }) => object),
    plan(asked) {
      const found = due().find(({ object }) => object === asked);
      if (!found) return { due: [] };
      const { id, consumer, event } = found;
      return {
        due: [
          {
            name: "deliver",
            mark: String(event.number),
            series: internalFailure,
            run: (signal) =>
              endingWith(signal, async () => {
                await unlessStopped(signal, () => tell(found));
                const confirm = (current: Run) => confirmed(current, consumer, event.number);
                // No `await` until it is recorded: the other consumer may be confirming its last one.
                const run = confirm(runs.find(id) as Run);
                const isSettled = run.outcome !== null && run.owed.length === 0;
                const forgotten = isSettled ? objectsOf(id, run) : [];
                runs.update(
                  id,
                  confirm,
                  forgotten.map((object) => ({ kind: "forget", object })),
                );
                if (isSettled) await folders.discardRun(id);
              }),
          },
        ],
      };
    },
  };
}
