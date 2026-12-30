import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { RunControl } from "../api/run-control.ts";
import { isNeeded, provide, wasProvided, withdrawNeed } from "../domain/preparation.ts";
import type { RunRepository } from "./ports.ts";
import { objectsOf } from "./work.ts";

export function createProvideEnvironment({
  runs,
  operatingCondition,
  wake,
}: {
  readonly runs: RunRepository;
  readonly operatingCondition: OperatingCondition;
  /** There is something to do with this object. */
  readonly wake: (object: string) => void;
}): RunControl["provideEnvironment"] {
  function find(run: string) {
    const found = runs.find(run);
    if (!found) throw new Error(`the run ${run} never started`);
    return found;
  }
  return async ({ run, ...provided }) => {
    const { need } = provided;
    const isAsked = () => !wasProvided(find(run), provided) && isNeeded(find(run), need);
    const condition = isAsked() ? await operatingCondition.check({ act: "accept" }) : undefined;

    // No `await` from here on: another allocation, or an order, may have come in the meantime.
    if (wasProvided(find(run), provided)) return { kind: "taken" };
    if (!isAsked()) {
      // Who asks ends the allocation, and this need gets nothing any more: the run says it again when it needs one.
      if (find(run).need === need) runs.update(run, withdrawNeed);
      return { kind: "not-needed" };
    }
    if (condition?.kind === "withheld") return { kind: "withheld" };
    runs.update(run, (current) => provide(current, provided));
    objectsOf(run, find(run)).forEach(wake);
    return { kind: "taken" };
  };
}
