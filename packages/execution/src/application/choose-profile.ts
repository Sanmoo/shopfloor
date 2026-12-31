import type { ModelQueue } from "@factory/definition/api/model-queue";
import { showInstant } from "@factory/shared/display-time";
import { type ChosenProfile, lastAtWork } from "../domain/beginning.ts";
import { profileFailures } from "../domain/cessation.ts";
import { delayOf, delays } from "../domain/delays.ts";
import { followQueue } from "../domain/preparation.ts";
import type { Profile } from "../domain/process.ts";
import { stopForMissingAgent, stopForQueue } from "../domain/stops.ts";
import type { ModelCatalog } from "./agent-port.ts";
import { type BoundActivity, isOver, type Over, type Pass } from "./pass.ts";
import type { Quotas } from "./quotas.ts";

type Queue = { readonly id: string; readonly profiles: readonly Profile[] };
type Exhausted = { readonly model: string; readonly until: string };
/** With which model the activity goes now, and the queue of each agent that it may call. */
export type Models = ChosenProfile & { readonly delegates: ReadonlyMap<string, Queue> };
export type ChooseProfile = (pass: Pass, activity: BoundActivity) => Promise<Models | Over>;

/** The queues are always the ones of the applied Definition. */
export function createChooseProfile({
  modelQueue,
  quotas,
  catalog,
}: {
  readonly modelQueue: ModelQueue;
  readonly quotas: Quotas;
  readonly catalog: ModelCatalog;
}): ChooseProfile {
  async function readQueue(pass: Pass, agent: string): Promise<Queue | Over> {
    const queue = await pass.ask(() => modelQueue.current({ agent }));
    switch (queue.kind) {
      case "nothing-applied":
        return pass.wait(delays.definition);
      case "agent-missing":
        pass.record((run, now) => stopForMissingAgent(run, pass.position, agent, now));
        return { again: undefined };
      case "offered":
        return queue;
    }
  }

  /** The ones without quota now, the first to have it back before the others. */
  const exhaustedIn = (profiles: readonly Profile[]): readonly Exhausted[] =>
    profiles
      .flatMap((profile) => {
        const until = quotas.until(profile);
        return until === null ? [] : [{ model: profile.model, until }];
      })
      .toSorted((one, other) => (one.until < other.until ? -1 : 1));

  const waitFor = (pass: Pass, { model, until }: Exhausted): Over =>
    pass.wait(
      delayOf("model-quota", {
        text: `A cota de ${model} acabou. A Factory continua sozinha às ${showInstant(until, "UTC")}.`,
      }),
    );

  /** The agent that the last invocation called, and had no quota: to begin before it has would only spend again until there. */
  function awaitedBy(pass: Pass, delegates: Models["delegates"]): Exhausted | undefined {
    const end = lastAtWork(pass.run(), pass.position)?.end;
    const profiles = end?.cause === "delegate-quota" && delegates.get(end.agent)?.profiles;
    if (!profiles) return undefined;
    const exhausted = exhaustedIn(profiles);
    return exhausted.length === profiles.length ? exhausted[0] : undefined;
  }

  /** The first that may be used, from the one in use on. */
  function choose(pass: Pass, { profiles }: Queue): ChosenProfile | Over {
    const { index: first, tried: failed } = pass.occurrence().queue!;
    const left = profiles.slice(first);
    const [soonest] = exhaustedIn(left);
    const tried = [...failed];
    for (const [index, profile] of left.entries()) {
      if (quotas.until(profile) !== null) continue;
      if (catalog.find(profile)) return { profile, index: first + index, tried };
      tried.push({ model: profile.model, reason: profileFailures.unknown });
    }
    if (soonest) return waitFor(pass, soonest);
    pass.record((run, moment) => stopForQueue(run, pass.position, tried, moment));
    return { again: undefined };
  }

  return async (pass, { step, definition }) => {
    const own = await readQueue(pass, step.agent);
    if (isOver(own)) return own;
    const delegates = new Map<string, Queue>();
    for (const agent of definition.agents[step.agent]!.delegates) {
      const queue = await readQueue(pass, agent);
      if (isOver(queue)) return queue;
      delegates.set(agent, queue);
    }
    if (pass.occurrence().queue?.id !== own.id)
      pass.record((run) => followQueue(run, pass.position, own.id));
    const awaited = awaitedBy(pass, delegates);
    if (awaited) return waitFor(pass, awaited);
    const chosen = choose(pass, own);
    return isOver(chosen) ? chosen : { ...chosen, delegates };
  };
}
