import type { SandboxSituation } from "../api/sandbox-situation.ts";
import { situationOf } from "../domain/life.ts";
import type { ResourceRepository } from "./repositories.ts";

export function createSandboxSituation(deps: {
  readonly resources: ResourceRepository;
  /** One look now, for a limited time. */
  readonly look: (id: string) => Promise<void>;
  /** There is something to do with this resource. */
  readonly wake: (id: string) => void;
}): SandboxSituation {
  function situation(id: string) {
    const resource = deps.resources.find(id);
    if (resource === undefined) throw new Error(`there was never a sandbox ${id}`);
    return situationOf(resource);
  }
  return {
    read: async ({ resource }) => situation(resource),
    async verify({ resource }) {
      situation(resource);
      await deps.look(resource);
      deps.wake(resource);
      return situation(resource);
    },
  };
}
