import type { Epoch } from "@factory/administration/api/epoch";
import type { ChangeActs } from "@factory/engineering/api/change-acts";
import type { ChangeSituation, KnownChange } from "@factory/engineering/api/change-situation";
import type { Before, Reply, Task } from "../domain/commands/given.ts";
import {
  runIsOver,
  savedText,
  stillAtRisk,
  stillUncertain,
  tasksDone,
} from "../domain/texts/notice-reply.ts";
import { secondsAfter } from "../domain/trouble.ts";
import { holds, riskOf } from "../domain/work/errand.ts";
import { knownRun } from "../domain/work/work.ts";
import type { createAskStop } from "./ask-stop.ts";
import type { Ask } from "./ask.ts";
import { type Place, secondsBetweenLooks, type Steps, type Waited } from "./errand-steps.ts";
import type { WorkRepository } from "./ports.ts";
import { readWork } from "./work-record.ts";

type Try = Extract<Task, { readonly kind: "save-in-run" | "save-after-run" | "look-again" }>;

/** Without an episode, nobody says when a try ends. */
const mostSecondsWithoutAnEnd = 30 * 60;

/** What the task is about, as Engineering says it. `of`: null for the one that there is. undefined: none. */
function triedIn({ effects, episodes }: KnownChange, { kind }: Try, of: string | null) {
  if (kind === "look-again") {
    const effect = effects.findLast(
      ({ type, effect: id }) =>
        (type === "branch" || type === "pull-request") && (of === null || id === of),
    );
    return effect && { of: effect.effect, at: effect.lastCheckedAt, cause: null };
  }
  const episode = episodes.find((each) => of === null || each.episode === of);
  return episode && { of: episode.episode, at: episode.lastTriedAt, cause: episode.cause };
}

/** What is asked for here is only taken, and ends later. Engineering is who knows when, and what came of it. */
export function createTryOnceMore({
  works,
  engineering: { changeActs, changeSituation },
  steps: { record, askedNow, finish, pass, refuse, isOpen },
  askStop,
  epoch,
  ask,
  newId,
  now,
}: {
  readonly works: WorkRepository;
  readonly engineering: {
    readonly changeActs: ChangeActs;
    readonly changeSituation: ChangeSituation;
  };
  readonly steps: Steps;
  readonly askStop: ReturnType<typeof createAskStop>;
  readonly epoch: Epoch;
  readonly ask: Ask;
  readonly newId: () => string;
  readonly now: () => string;
}) {
  /** Recorded before anything goes out: after a fall, nobody knows whether it did. */
  function firstLook(place: Place, task: Try, change: KnownChange): Before {
    const of = task.kind === "look-again" ? null : task.episode;
    const tried = triedIn(change, task, of);
    const { length: losses } = change.losses;
    const before = { of: tried?.of ?? of, triedAt: tried?.at ?? null, losses, askedAt: null };
    record(place, (errand) => ({ ...errand, before }));
    return before;
  }

  /** Nothing was done with the one of before, and nothing ever is. */
  async function withAnotherIdentity(place: Place, task: Try): Promise<Waited> {
    const id = `${(await epoch.current()).epoch}-${newId()}`;
    record(place, ({ tasks, ...errand }) => ({
      ...errand,
      tasks: [{ ...task, id }, ...tasks.slice(1)],
    }));
    return { waitSeconds: secondsBetweenLooks };
  }

  async function askEngineering(
    place: Place,
    task: Exclude<Try, { readonly kind: "save-in-run" }>,
    of: string,
    signal: AbortSignal,
  ): Promise<Waited> {
    const { command, unit } = place;
    const request = { command: { id: task.id, author: command.by }, unit };
    const what = `${task.kind} of the command ${command.id}`;
    const answer = await ask(signal, what, async () =>
      task.kind === "look-again"
        ? await changeActs.checkAgain({ ...request, effect: of })
        : await changeActs.preserveAgain({ ...request, episode: of }),
    );
    switch (answer?.kind) {
      case undefined:
        return undefined;
      // It was saved before, or lost: the next look says which.
      case "already-closed":
      case "accepted":
        return askedNow(place);
      case "already-settled":
        return pass(place);
      // Engineering is still to hear that the run is over.
      case "run-still-open":
      case "stale-epoch":
        return withAnotherIdentity(place, task);
      case "conflict":
      case "unknown-episode":
      case "unknown-effect":
        throw new Error(`Engineering did not take ${what}: ${answer.kind}`);
    }
  }

  /** Why the try did not help. null: nobody knows that yet. */
  function failureOf(
    place: Place,
    tried: ReturnType<typeof triedIn>,
    { triedAt, isLate }: { readonly triedAt: string | null; readonly isLate: boolean },
  ): Reply | null {
    const { unit, errand } = place;
    const { notice } = errand;
    if (tried) {
      if (tried.at === triedAt) return null;
      return tried.cause
        ? stillAtRisk(notice, isOpen(place), tried.cause.text)
        : stillUncertain(notice, isOpen(place));
    }
    const risk = isLate ? riskOf(readWork(works, unit), errand) : undefined;
    return risk ? stillAtRisk(notice, isOpen(place), risk) : null;
  }

  /** What became of the work. */
  function savedIn({ losses }: KnownChange, since: string, before: Before): string {
    // It may have been lost before the first look, and a clock that went back would hide one that came after it.
    const lost = losses.filter(({ at }, index) => at >= since || index >= before.losses);
    return savedText(lost.map(({ cause }) => cause.text));
  }

  /** `isGone`: the run had nothing at risk any more when `change` was asked for. */
  function lookAgain(
    place: Place,
    task: Try,
    { change, before, isGone }: { change: KnownChange; before: Before; isGone: boolean },
  ): Waited {
    const { errand } = place;
    const tried = triedIn(change, task, before.of);
    const isInRun = task.kind === "save-in-run";
    if (tried === undefined && (!isInRun || isGone))
      return finish(
        place,
        task.kind === "look-again" ? tasksDone[task.kind] : savedIn(change, errand.since, before),
      );
    const isLate = secondsAfter(before.askedAt!, mostSecondsWithoutAnEnd) <= now();
    const failure = failureOf(place, tried, { triedAt: before.triedAt, isLate });
    if (failure) return refuse(place, failure);
    // Execution goes on without that work, and Engineering did not say what became of it.
    if (isInRun && isGone && isLate) return finish(place, tasksDone.checkAgain);
    return { waitSeconds: secondsBetweenLooks };
  }

  return async (place: Place, task: Try, signal: AbortSignal): Promise<Waited> => {
    const { unit, errand } = place;
    const work = readWork(works, unit);
    if (task.kind === "save-in-run" && knownRun(work, errand.on!.run).over)
      return refuse(place, runIsOver(errand.notice));
    // What was lost may be recorded between the two: the other way around, the answer would say that all of it was saved.
    const isGone = !holds(work, errand.on, ["not-preserved"]);
    const change = await ask(signal, `the situation of the unit ${unit}`, () =>
      changeSituation.read({ unit }),
    );
    if (change === undefined) return undefined;
    if (change.kind !== "known") return { waitSeconds: 60 };
    const before = errand.before ?? firstLook(place, task, change);
    if (before.askedAt !== null) return lookAgain(place, task, { change, before, isGone });
    if (task.kind === "save-in-run") return askStop(place, task, signal);
    return before.of === null ? pass(place) : askEngineering(place, task, before.of, signal);
  };
}
