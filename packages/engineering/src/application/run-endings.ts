import type { RunEndings } from "@factory/execution/api/run-endings";
import { runOver } from "../domain/ending.ts";
import { sandboxesOwing } from "../domain/episode.ts";
import type { Debts } from "./debts.ts";
import type { ChangeRepository } from "./ports.ts";

export function createRunEndings(deps: {
  readonly changes: Pick<ChangeRepository, "find" | "update">;
  readonly debts: Pick<Debts, "pay">;
  readonly newId: () => string;
  readonly now: () => string;
}): RunEndings {
  const { changes, debts } = deps;

  /** The end is the last event of a run: once it is known, whatever its number, it is a repetition. */
  async function over(unit: string, run: string, retained: Parameters<typeof runOver>[2]) {
    changes.update(unit, (current) => runOver(current, run, retained));
    for (const sandbox of sandboxesOwing(changes.find(unit)!)) await debts.pay(unit, sandbox);
    return { kind: "recorded" } as const;
  }

  return {
    concluded: ({ unit, run }) => over(unit, run, null),
    ended: ({ unit, run, retained }) =>
      over(
        unit,
        run,
        retained?.episode === null
          ? { id: deps.newId(), at: deps.now(), cause: retained.cause }
          : null,
      ),
  };
}
