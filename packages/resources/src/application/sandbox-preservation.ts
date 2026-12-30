import type { SandboxPreservation } from "../api/sandbox-preservation.ts";
import { release } from "../domain/ending.ts";
import { closeEpisode, openEpisode } from "../domain/preservation.ts";
import { change } from "./change.ts";
import type { ResourceRepository } from "./repositories.ts";

export function createSandboxPreservation(deps: {
  readonly resources: ResourceRepository;
  readonly now: () => string;
  /** There is something to do with this resource. */
  readonly wake: (id: string) => void;
}): SandboxPreservation {
  const { resources } = deps;
  return {
    async release({ resource }) {
      change(resources, resource, (current) => release(current, "preservation", deps.now()));
      deps.wake(resource);
      return { kind: "released" };
    },
    openEpisode: async ({ resource, episode }) =>
      resources.update(resource, (current) => openEpisode(current, episode)),
    async closeEpisode({ resource, episode }) {
      change(resources, resource, (current) => closeEpisode(current, episode));
      return { kind: "closed" };
    },
  };
}
