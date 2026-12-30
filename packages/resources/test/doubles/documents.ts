import type {
  ImageRepository,
  Repository,
  ResourceRepository,
} from "../../src/application/repositories.ts";
import { isPending } from "../../src/domain/ending.ts";
import type { Image } from "../../src/domain/image.ts";
import { isUnsettled } from "../../src/domain/preparation.ts";
import { isOpen, type Resource } from "../../src/domain/resource.ts";
import { reach, type Writes } from "./writes.ts";

/** `kept`: what a small database would have. */
export function documentsInMemory<Aggregate>(
  kept: Map<string, Aggregate>,
  writes: Writes,
  check: () => void = () => {},
): Repository<Aggregate> {
  function save(id: string, aggregate: Aggregate) {
    kept.set(id, aggregate);
    check();
    writes.done += 1;
  }
  return {
    find(id) {
      reach(writes);
      return kept.get(id);
    },
    create(id, { aggregate, answer }) {
      reach(writes);
      if (kept.has(id)) throw new Error(`${id} already exists`);
      save(id, aggregate);
      return answer;
    },
    update(id, decide) {
      reach(writes);
      const { aggregate, answer } = decide(kept.get(id)!);
      save(id, aggregate);
      return answer;
    },
  };
}

export const imagesInMemory = (kept: Map<string, Image>, writes: Writes): ImageRepository => ({
  ...documentsInMemory(kept, writes),
  pending() {
    reach(writes);
    return [...kept].filter(([, image]) => isUnsettled(image)).map(([id]) => id);
  },
});

export function resourcesInMemory(kept: Map<string, Resource>, writes: Writes): ResourceRepository {
  const all = () => {
    reach(writes);
    return [...kept.values()];
  };
  const isUnique = (values: readonly string[]) => new Set(values).size === values.length;
  return {
    ...documentsInMemory(kept, writes, () => {
      const resources = [...kept.values()];
      const owners = resources.filter(isOpen).map(({ request }) => request.owner.unit);
      if (!isUnique(resources.flatMap(({ request }) => request.id ?? [])) || !isUnique(owners)) {
        throw new Error("a request, or an owner, has two resources");
      }
    }),
    ofRequest: (request) => all().find((resource) => resource.request.id === request),
    ofSlot: (slot) => all().filter(({ request }) => request.slot === slot),
    ofOwner: ({ unit }) => all().filter(({ request }) => request.owner.unit === unit),
    pending: () =>
      all()
        .filter(isPending)
        .map(({ id }) => id),
    instances: () => all().flatMap(({ instance }) => instance ?? []),
    hasOpen: ({ unit }) =>
      all().some((resource) => isOpen(resource) && resource.request.owner.unit === unit),
  };
}
