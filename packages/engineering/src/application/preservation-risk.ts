import type { PreservationRisk } from "../api/preservation-risk.ts";
import type { Change, Episode } from "../domain/change.ts";
import { discarded } from "../domain/ending.ts";
import { isMoreAtRisk, safePointIn } from "../domain/episode.ts";
import type { Debts } from "./debts.ts";
import type { ChangeRepository } from "./ports.ts";

/** Reads only the records: who gives up the work never waits for the sandbox where it is. */
export function createPreservationRisk(deps: {
  readonly changes: Pick<ChangeRepository, "find" | "update">;
  readonly debts: Pick<Debts, "pay">;
  readonly now: () => string;
}): PreservationRisk {
  const { changes } = deps;

  function find({ unit, episode: id }: { readonly unit: string; readonly episode: string }) {
    const change = changes.find(unit);
    const episode = change?.episodes.find((each) => each.id === id);
    return episode && { change: change as Change, episode };
  }

  function discard(
    unit: string,
    { change, episode }: { readonly change: Change; readonly episode: Episode },
    act: string,
  ): "recorded" | "already-closed" {
    if (!episode.isOpen) return episode.discardedBy === act ? "recorded" : "already-closed";
    // Nobody saw what it is doing now. Who asks again gets an answer when it stops.
    if (episode.isActive) throw new Error(`the agent still works on what ${episode.id} has`);
    changes.update(unit, () => discarded(change, episode, { act, at: deps.now() }));
    return "recorded";
  }

  return {
    async read(request) {
      const found = find(request);
      if (found === undefined) return { kind: "unknown-episode" };
      const { change, episode } = found;
      if (!episode.isOpen) return { kind: "closed" };
      const safePoint = safePointIn(change, episode.sandbox);
      return {
        kind: "open",
        // The target is not something that was saved.
        safePoint: safePoint === change.startCommit ? null : safePoint,
        atRisk: episode.atRisk,
        dataMissing: isMoreAtRisk(episode),
        cause: episode.cause,
        discardable: !episode.isActive,
      };
    },
    async discarded({ act, ...request }) {
      const found = find(request);
      if (found === undefined) return { kind: "unknown-episode" };
      const kind = discard(request.unit, found, act);
      // After a fall in the middle, who asks again pays it.
      await deps.debts.pay(request.unit, found.episode.sandbox);
      return { kind };
    },
  };
}
