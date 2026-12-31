import type { ModelQueue } from "@factory/definition/api/model-queue";
import type { ChosenProfile } from "../domain/beginning.ts";
import { endQueue, profileFailures } from "../domain/cessation.ts";
import { delays } from "../domain/delays.ts";
import { followQueue } from "../domain/preparation.ts";
import type { Profile } from "../domain/process.ts";
import { accountOf } from "../domain/quota.ts";
import { stopForMissingAgent } from "../domain/stops.ts";
import type { ModelCatalog } from "./agent-port.ts";
import { type BoundActivity, isOver, type Over, type Pass } from "./pass.ts";
import type { Quotas } from "./quotas.ts";

type Queue = { readonly id: string; readonly profiles: readonly Profile[] };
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

  /** The first that may be used, from the one in use on. */
  function choose(pass: Pass, agent: string, { id, profiles }: Queue): ChosenProfile | Over {
    const { index: first, ...before } = pass.occurrence().queue!;
    const tried = [...before.tried];
    const withoutQuota = [...before.withoutQuota];
    for (const [index, profile] of profiles.entries()) {
      if (index < first) continue;
      if (quotas.until(profile) !== null) withoutQuota.push(accountOf(profile));
      else if (catalog.find(profile)) return { profile, index, tried, withoutQuota };
      else tried.push({ model: profile.model, reason: profileFailures.unknown });
    }
    const over = { agent, id, tried, withoutQuota };
    pass.record((run, moment) => endQueue(run, pass.position, over, moment));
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
    const chosen = choose(pass, step.agent, own);
    return isOver(chosen) ? chosen : { ...chosen, delegates };
  };
}
