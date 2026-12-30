import type { PreservationDiscard } from "../api/preservation-discard.ts";
import { discard, hasEpisode } from "../domain/preservation.ts";
import type { ResourceRepository } from "./repositories.ts";

export function createPreservationDiscard(deps: {
  readonly resources: ResourceRepository;
  readonly now: () => string;
  /** There is something to do with this resource. */
  readonly wake: (id: string) => void;
}): PreservationDiscard {
  const { resources } = deps;
  return {
    async discard({ owner, episode, act }) {
      const resource = resources.ofOwner(owner).find((one) => hasEpisode(one, episode));
      if (resource === undefined) return { kind: "unknown-episode" };
      const answer = resources.update(resource.id, (current) =>
        discard(current, { episode, act }, deps.now()),
      );
      deps.wake(resource.id);
      return answer;
    },
  };
}
