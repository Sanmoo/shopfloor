import { leftIn, withEpisode, withoutLook } from "../domain/episode.ts";
import { isAcceptedIn, type StartedChange } from "../domain/delivery.ts";
import type { ChangeRepository } from "./ports.ts";
import type { Receiving } from "./receiving.ts";

/**
 * A fall may have come after some commits, and before their record. Once, before anybody asks: from then on, what is said to be at risk, or lost,
 * comes only from the records.
 */
export function createFindWhatCame(deps: {
  readonly changes: Pick<ChangeRepository, "looking" | "update">;
  readonly receiving: Pick<Receiving, "remembered">;
  /** The team sees it. */
  readonly onFailure: (
    about: { readonly unit: string; readonly sandbox: string },
    error: unknown,
  ) => void;
}): () => Promise<void> {
  const { changes } = deps;
  return async () => {
    for (const { unit, change } of changes.looking())
      for (const { sandbox } of change.looks) {
        // Another agent may already work from what was recorded: then it stays aside.
        const isOver = leftIn(change, sandbox)?.isFinal === true;
        const hasWorked = !isOver && !isAcceptedIn(change, sandbox);
        try {
          const { decide, unsaved, unknown } = await deps.receiving.remembered(
            { unit, sandbox },
            change as StartedChange,
            { seen: undefined, hasWorked },
          );
          changes.update(unit, (current) => {
            const { commits: atRisk, isDataMissing } = unsaved;
            const known = isDataMissing ? { atRisk } : { atRisk, isDataMissing };
            const next = withEpisode(decide(current as StartedChange), sandbox, known);
            return isOver && unknown === null ? withoutLook(next, sandbox) : next;
          });
          if (unknown !== null)
            throw new Error(`nobody knows whether the commit ${unknown} is here`);
        } catch (error) {
          // A damaged repository holds only the units it has, and not the start. The next one looks again.
          deps.onFailure({ unit, sandbox }, error);
        }
      }
  };
}
