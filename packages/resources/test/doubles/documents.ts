import type {
  Answer,
  ImageRepository,
  Receipt,
  Receipts,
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
    all() {
      reach(writes);
      return [...kept].map(([id, aggregate]) => ({ id, aggregate }));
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

/** By the identity of the command. */
export type KeptReceipts = Map<string, { readonly input: string; readonly answer: Answer }>;

/** `work`: one write, with the receipt inside. */
function once<A extends Answer>(kept: KeptReceipts, { id, input }: Receipt, work: () => A) {
  const known = kept.get(id);
  if (known) {
    const isSame = known.input === JSON.stringify(input);
    return isSame ? (known.answer as A) : { kind: "conflict" as const };
  }
  const answer = work();
  kept.set(id, { input: JSON.stringify(input), answer });
  return answer;
}

export const receiptsInMemory = (kept: KeptReceipts, writes: Writes): Receipts => ({
  keep(receipt, answer) {
    reach(writes);
    return once(kept, receipt, () => {
      writes.done += 1;
      return answer;
    });
  },
});

export function resourcesInMemory(
  kept: Map<string, Resource>,
  receipts: KeptReceipts,
  writes: Writes,
): ResourceRepository {
  const all = () => {
    reach(writes);
    return [...kept.values()];
  };
  const isUnique = (values: readonly string[]) => new Set(values).size === values.length;
  const documents = documentsInMemory(kept, writes, () => {
    const resources = [...kept.values()];
    const owners = resources.filter(isOpen).map(({ request }) => request.owner.unit);
    if (!isUnique(resources.flatMap(({ request }) => request.id ?? [])) || !isUnique(owners)) {
      throw new Error("a request, or an owner, has two resources");
    }
  });
  return {
    ...documents,
    open() {
      throw new Error("what may still act is asked over the real records");
    },
    has: (id) => all().some((resource) => resource.id === id),
    inSlot: (slot) =>
      documents.all().filter((one) => "aggregate" in one && one.aggregate.request.slot === slot),
    uses() {
      throw new Error("the images are listed over the real records");
    },
    obey(id, decide, receipt) {
      reach(writes);
      return once(receipts, receipt, () => documents.update(id, decide));
    },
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
