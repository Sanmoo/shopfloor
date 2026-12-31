import type { DefinitionContent } from "@factory/definition/api/definition-content";
import type { ModelQueue } from "@factory/definition/api/model-queue";
import type { DefinitionVersion } from "@factory/definition/api/types";
import { internalFailure } from "@factory/shared/retry";
import type { StopCause } from "../api/types.ts";
import { beginQueueAgain, endWait, occurrenceAt, quotaWaits } from "../domain/cessation.ts";
import { hasBalance, stopWithoutBalance } from "../domain/limits.ts";
import { isStopped } from "../domain/preparation.ts";
import { agentStepAt, type Run } from "../domain/run.ts";
import { missingAgent, type Moment, resolveCauses } from "../domain/stops.ts";
import type { Operation } from "./cease.ts";
import { endingWith, unlessStopped } from "./pass.ts";
import type { RunRepository } from "./ports.ts";
import type { Quotas } from "./quotas.ts";

export const queuesObject = "queues";
const msBetweenLooks = 60_000;

/**
 * The team applies another Definition, or makes the agent come back to it: whoever stopped for lack of that goes on without an act. And so does
 * whoever waits for quota, also as soon as one of its models has it again.
 */
export function createCompareQueues({
  runs,
  quotas,
  modelQueue,
  definitionContent,
  elapsed,
  moment,
  wake,
}: {
  readonly runs: RunRepository;
  readonly quotas: Quotas;
  readonly modelQueue: ModelQueue;
  readonly definitionContent: DefinitionContent;
  readonly elapsed: () => number;
  readonly moment: () => Moment;
  /** The loop has something new to do. */
  readonly wake: () => void;
}): {
  readonly objects: () => readonly string[];
  readonly plan: (now: Temporal.Instant) => {
    readonly due: readonly Operation[];
    readonly next?: Temporal.Instant;
  };
} {
  /** By `elapsed`, of the last look that got to its end in this start. */
  let lookedAt = Number.NEGATIVE_INFINITY;

  const isOfQueue = ({ code }: StopCause) =>
    code === "queue-exhausted" || code === "access-blocked";
  // A damaged record holds only its own run.
  const open = () => runs.open().flatMap((found) => ("run" in found ? [found] : []));
  const waiting = () =>
    open().flatMap(({ id, run }) => quotaWaits(run).map((each) => ({ ...each, id, run })));
  const stopped = () =>
    open().flatMap(({ id, run }) =>
      run.stops
        .filter(({ causes }) => causes.some(isOfQueue))
        .map(({ stop, position }) => ({
          id,
          run,
          stop,
          occurrence: occurrenceAt(run, position!),
        })),
    );

  async function compare(
    { id, run, occurrence, stop }: ReturnType<typeof stopped>[number],
    signal: AbortSignal,
  ): Promise<void> {
    const version = run.request.definition as DefinitionVersion;
    const content = await unlessStopped(signal, () => definitionContent.read({ version }));
    // Who works on the activity says that it cannot be read.
    if (content.kind === "unreadable") return;
    const { processes, agents } = content.definition;
    const { agent } = agentStepAt(processes[run.request.process]!, run, occurrence.position);
    const missing = new Set<string>();
    let hasChanged = false;
    for (const name of [agent, ...agents[agent]!.delegates]) {
      const queue = await unlessStopped(signal, () => modelQueue.current({ agent: name }));
      if (queue.kind === "nothing-applied") return;
      if (queue.kind === "agent-missing") missing.add(missingAgent(name).text);
      else if (name === agent) hasChanged = queue.id !== occurrence.queue?.id;
    }
    const isResolved = (cause: StopCause) =>
      isOfQueue(cause) &&
      (cause.fact.code === "agent-missing" ? !missing.has(cause.fact.text) : hasChanged);
    const isOpen = ({ stops }: Run) =>
      stops.some((each) => each.stop === stop && each.causes.some(isResolved));
    if (!isOpen(run)) return;
    runs.update(id, (current) => {
      const resolved = resolveCauses(current, stop, isResolved);
      // Now: the queue may be the one of before again when the activity goes on. After an act of the team, an agent may already use its place.
      return hasChanged && isOpen(current)
        ? beginQueueAgain(resolved, occurrence.position)
        : resolved;
    });
    wake();
  }

  async function lookAtWait(
    { id, position, waiting: known }: ReturnType<typeof waiting>[number],
    signal: AbortSignal,
  ): Promise<void> {
    const queue = await unlessStopped(signal, () => modelQueue.current({ agent: known.agent }));
    // No `await` from here on: an act may have ended it in the meantime, and it may even wait again.
    const found = waiting().find((each) => each.id === id && each.position === position);
    if (found?.waiting.since !== known.since) return;
    // Without the agent, the work says what is missing.
    const hasChanged =
      queue.kind === "agent-missing" || (queue.kind === "offered" && queue.id !== known.queue);
    if (hasChanged || known.models.some((model) => quotas.until(model) === null))
      runs.update(id, (current) => endWait(current, position));
    // Whoever set the limit does not have to wait for the quota to know that nothing is left of it.
    else if (!hasBalance(found.run, position) && !isStopped(found.run, position, "run-activity"))
      runs.update(id, (current) => stopWithoutBalance(current, position, moment()));
    else return;
    wake();
  }

  return {
    objects: () => (stopped().length + waiting().length > 0 ? [queuesObject] : []),
    plan(now) {
      const left = lookedAt + msBetweenLooks - elapsed();
      if (left > 0) return { due: [], next: now.add({ milliseconds: Math.ceil(left) }) };
      return {
        due: [
          {
            name: "compare",
            mark: String(lookedAt),
            series: internalFailure,
            run: (signal) =>
              endingWith(signal, async () => {
                for (const each of waiting()) await lookAtWait(each, signal);
                for (const each of stopped()) await compare(each, signal);
                lookedAt = elapsed();
              }),
          },
        ],
      };
    },
  };
}
