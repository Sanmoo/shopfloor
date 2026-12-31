import type { Look, Unsaved } from "../domain/change.ts";
import type { StartedChange } from "../domain/delivery.ts";
import {
  atRisk,
  isSafe,
  lookIn,
  openEpisodeIn,
  type Risk,
  riskIn,
  withEpisode,
  withLook,
} from "../domain/episode.ts";
import type { Fact } from "../domain/fact.ts";
import type { Debts } from "./debts.ts";
import type { ChangeRepository } from "./ports.ts";
import type { Decide } from "./receiving.ts";

type Failed = {
  readonly cause: Fact | null;
  readonly unsaved: Unsaved;
  readonly decide: Decide;
  /** The agent goes on there. */
  readonly isActive: boolean;
};
export type Episodes = ReturnType<typeof createEpisodes>;

/** What is only in a sandbox, while it cannot be saved. */
export function createEpisodes(deps: {
  readonly changes: Pick<ChangeRepository, "find" | "update">;
  readonly debts: Pick<Debts, "pay">;
  readonly newId: () => string;
  readonly now: () => string;
  /** Of the module. */
  readonly stopping: AbortSignal;
}) {
  const { changes } = deps;

  /** What did not come because of the stop is not lost, nor is it safe. */
  function mayRecord(): void {
    if (deps.stopping.aborted) throw new Error("the module stopped before the answer");
  }

  return {
    mayRecord,

    /** Before anything else is tried: after a fall, the sandbox may not say it again. */
    note(unit: string, look: Look): void {
      mayRecord();
      const change = changes.find(unit)!;
      if (isSafe(look) && lookIn(change, look.sandbox) === undefined) return;
      changes.update(unit, (current) => withLook(current, look));
    },

    /** Execution asks about it: the agent stopped. Also when no answer comes. */
    stopped(unit: string, sandbox: string): void {
      if (openEpisodeIn(changes.find(unit)!, sandbox)?.isActive)
        changes.update(unit, (current) => withEpisode(current, sandbox, { isActive: false }));
    },

    /**
     * One more try failed. `decide`: with what came all the same. Without a cause, throws: the repository of the unit may still come from
     * GitHub, and nobody has to do anything.
     */
    async open(unit: string, sandbox: string, { cause, decide, ...failed }: Failed): Promise<Risk> {
      mayRecord();
      if (cause === null)
        throw new Error(
          `the work in the sandbox ${sandbox} was not saved: its repository did not come from GitHub yet`,
        );
      const tried = { id: deps.newId(), at: deps.now(), cause, ...failed };
      changes.update(unit, (current) => atRisk(decide(current as StartedChange), sandbox, tried));
      const risk = riskIn(changes.find(unit)!, sandbox);
      await deps.debts.pay(unit, sandbox);
      return risk;
    },
  };
}
