import type {
  AnswerRecords,
  ChangeRepository,
  RepositoryRecords,
} from "../../src/application/ports.ts";
import type { Change } from "../../src/domain/change.ts";
import type { Repository } from "../../src/domain/repository.ts";
import { reach, type Writes } from "./writes.ts";

/** `kept`: what a small database would have, by the unit. */
export function changesInMemory(
  kept: Map<string, Change>,
  writes: Writes,
): Pick<ChangeRepository, "find" | "update"> {
  return {
    find(unit) {
      reach(writes);
      return kept.get(unit);
    },
    update(unit, decide) {
      reach(writes);
      kept.set(unit, decide(kept.get(unit)!));
      writes.done += 1;
    },
  };
}

/** `kept`: by the number. */
export function repositoriesInMemory(
  kept: Map<number, Repository>,
  writes: Writes,
): RepositoryRecords {
  return {
    find(number) {
      reach(writes);
      return kept.get(number);
    },
    save(repository) {
      reach(writes);
      kept.set(repository.number, repository);
      writes.done += 1;
    },
    pending() {
      reach(writes);
      return [...kept.values()].filter(({ pending }) => pending).map(({ number }) => number);
    },
  };
}

/** `kept`: the commit of each answer, by the request. */
export function answersInMemory(kept: Map<string, string>, writes: Writes): AnswerRecords {
  const keyOf = (request: Parameters<AnswerRecords["declaredIn"]>[0]) =>
    `${request.unit}/${request.run}/${request.position}/${request.attempt}/${request.request}`;
  return {
    declaredIn(request) {
      reach(writes);
      return kept.get(keyOf(request));
    },
    keepDeclared(request, commit) {
      reach(writes);
      if (kept.has(keyOf(request))) throw new Error(`${keyOf(request)} is already answered`);
      kept.set(keyOf(request), commit);
      writes.done += 1;
    },
  };
}
