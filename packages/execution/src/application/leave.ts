import type { Sandboxes } from "@factory/resources/api/sandboxes";
import { urgent } from "@factory/shared/retry";
import type { ChangeAroundActivity } from "../api/change-around-activity.ts";
import { occurrenceAt } from "../domain/cessation.ts";
import { finish, outcomeOf } from "../domain/finishing.ts";
import { nextOfEnvironment } from "../domain/leaving.ts";
import type { Run } from "../domain/run.ts";
import {
  beginSaving,
  giveUpSaving,
  leaveEnvironment,
  noteSaved,
  turnsIn,
} from "../domain/saving.ts";
import type { Moment } from "../domain/stops.ts";
import type { Operation } from "./cease.ts";
import type { InUse } from "./in-use.ts";
import { endingWith, type Over, unlessStopped } from "./pass.ts";
import type { RunRepository } from "./ports.ts";
import { objectOfOccurrence } from "./work.ts";

export const objectOfRun = (run: string): string => `run/${run}`;

/**
 * Lets go of the environment of each run that does not need it any more, and only after Engineering said that the work there is safe. When the
 * sandbox goes on, only has the work saved. A run that got to its end, and has nothing in use, finishes.
 */
export function createLeave({
  runs,
  inUse,
  changeAroundActivity: { engineering },
  sandboxes,
  moment,
  wake,
}: {
  readonly runs: RunRepository;
  readonly inUse: InUse;
  readonly changeAroundActivity: { readonly engineering: ChangeAroundActivity };
  readonly sandboxes: Sandboxes;
  readonly moment: () => Moment;
  /** The loop has something new to do. */
  readonly wake: () => void;
}): {
  readonly objects: () => readonly string[];
  readonly plan: (object: string) => { readonly due: readonly Operation[] };
  /** Told by the loop when it gives up an operation. */
  readonly giveUp: (failure: { readonly object: string; readonly operation: string }) => void;
} {
  const nextOf = (id: string, run: Run) =>
    nextOfEnvironment(run, runs.restriction(), (position) =>
      inUse.begun.has(objectOfOccurrence(id, position)),
    );
  const read = (id: string) => runs.find(id) as Run;

  const due = () =>
    runs.open().flatMap((found) => {
      // A damaged record holds only its own run.
      if (!("run" in found) || inUse.has(found.id)) return [];
      const next = nextOf(found.id, found.run) ?? outcomeOf(found.run);
      return next === null ? [] : [{ ...found, object: objectOfRun(found.id), next }];
    });

  /** Asks Engineering, unless it answered already. */
  async function save(id: string, signal: AbortSignal): Promise<void> {
    const run = read(id);
    const { preservation, user, resource, inspectedTurns } = run.sandbox!;
    if (preservation!.answer !== null) return;
    const { position, attempt, mayModify } = user;
    const numberIn = (current: Run) => occurrenceAt(current, position).preservations;
    const cessation = numberIn(run);
    const answer = await unlessStopped(signal, () =>
      engineering.preserve({
        unit: run.request.unit,
        run: id,
        position,
        attempt,
        sandbox: resource as string,
        mayModify,
        cessation,
        final: preservation!.isFinal,
        nothingRan: turnsIn(run) === inspectedTurns,
      }),
    );
    // The sandbox may be gone since then, and that is another question.
    runs.update(id, (current) =>
      numberIn(current) === cessation ? noteSaved(current, answer, moment()) : current,
    );
  }

  async function run(id: string, signal: AbortSignal): Promise<Over["again"]> {
    const next = nextOf(id, read(id));
    // Another operation began in the meantime, or an order came.
    if (next === null || inUse.has(id)) return { waitSeconds: 1 };
    const { sandbox } = read(id);
    // Without a sandbox to ask about, the end of the allocation is all: Resources ends whatever still opens under it.
    if (sandbox && sandbox.resource !== null) {
      const { resource } = sandbox;
      runs.update(id, (current) => beginSaving(current, next === "leave"));
      await save(id, signal);
      // It goes on, or Engineering has to answer another question, or the team has to say what becomes of the work.
      const saved = read(id);
      const isAsked = saved.sandbox!.preservation?.answer === null;
      if (next === "preserve" || isAsked || nextOf(id, saved) !== "leave") return undefined;
      await unlessStopped(signal, () => sandboxes.releaseUse({ resource }));
    }
    runs.update(id, (current) => leaveEnvironment(current, moment().now));
    return undefined;
  }

  /** Whatever comes from the moment in which it is due finds the run already over. */
  const finishing = (id: string, outcome: "concluded" | "ended"): Operation => ({
    name: "finish",
    mark: outcome,
    series: urgent,
    async run() {
      runs.update(id, (current) => finish(current, outcome, moment().now));
    },
  });

  return {
    objects: () => due().map(({ object }) => object),
    plan(asked) {
      const found = due().find(({ object }) => object === asked);
      if (!found) return { due: [] };
      const { id, next } = found;
      if (next === "concluded" || next === "ended") return { due: [finishing(id, next)] };
      const { allocation, sandbox, occurrences } = found.run;
      const numbers = occurrences.map(({ preservations }) => preservations);
      return {
        due: [
          {
            name: next,
            mark: [allocation, sandbox?.resource, ...numbers].join("/"),
            series: urgent,
            async run(signal) {
              const again = await endingWith(signal, () => run(id, signal));
              // Somebody may be waiting for a sandbox that is safe, or for another one.
              if (!again) wake();
              return again;
            },
          },
        ],
      };
    },
    giveUp({ object, operation }) {
      const found = due().find((each) => each.object === object);
      // What comes after the answer is tried until it is done.
      if (found?.run.sandbox?.preservation?.answer !== null) return;
      // What the team asks after it begins another series.
      const renewed = { kind: "renew", object, operation } as const;
      runs.update(found.id, (current) => giveUpSaving(current, moment()), [renewed]);
      wake();
    },
  };
}
