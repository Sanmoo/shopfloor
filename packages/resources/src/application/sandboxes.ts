import type { ConfigurationHold } from "@factory/administration/api/configuration-hold";
import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { SandboxProviders } from "@factory/administration/api/sandbox-providers";
import type { Sandboxes } from "../api/sandboxes.ts";
import { release } from "../domain/ending.ts";
import type { Image } from "../domain/image.ts";
import { answerTo, register, type SandboxAnswer, type SandboxRequest } from "../domain/resource.ts";
import { change } from "./change.ts";
import type {
  ExecutionCapacityRepository,
  Repository,
  ResourceRepository,
} from "./repositories.ts";

export function createSandboxes(deps: {
  readonly capacity: ExecutionCapacityRepository;
  readonly images: Repository<Image>;
  readonly resources: ResourceRepository;
  readonly configurationHold: ConfigurationHold;
  readonly operatingCondition: OperatingCondition;
  readonly sandboxProviders: SandboxProviders;
  readonly newId: () => string;
  readonly now: () => string;
  /** There is something to do with this resource. */
  readonly wake: (id: string) => void;
}): Sandboxes {
  const { capacity, images, resources, configurationHold, operatingCondition } = deps;

  function known(request: SandboxRequest): SandboxAnswer | undefined {
    const resource = resources.ofRequest(request.id);
    if (resource === undefined) return undefined;
    const answer = answerTo(resource, request, capacity.find(request.slot));
    if (answer.kind !== "ready" || resource.isOffered) return answer;
    return resources.update(resource.id, (current) => ({
      aggregate: { ...current, isOffered: true },
      answer,
    }));
  }

  return {
    async request(request) {
      const answer = known(request);
      if (answer) return answer;
      const { result } = await configurationHold.whileUnchanged(async () => {
        const configured = await deps.sandboxProviders.current();
        // The last question: the Configuration is held, and a stop may begin at any time.
        const condition = await operatingCondition.check({ act: "start" });
        // From here on nothing waits. The same request may have come in meanwhile.
        const again = known(request);
        if (again) return again;
        const decided = register(deps.newId(), request, {
          capacity: capacity.find(request.slot),
          providers: configured.kind === "configured" ? configured.providers : [],
          isWithheld: condition.kind === "withheld",
          hasPrevious: resources.hasOpen(request.owner),
          image: images.find(request.image.image),
        });
        const { resource } = decided;
        if (resource === undefined) return decided.answer;
        resources.create(resource.id, { aggregate: resource, answer: decided.answer });
        deps.wake(resource.id);
        return decided.answer;
      });
      return result;
    },
    async releaseUse({ resource }) {
      change(resources, resource, (current) => release(current, "use", deps.now()));
      deps.wake(resource);
      return { kind: "released" };
    },
  };
}
