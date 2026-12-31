import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { RunControl } from "../api/run-control.ts";
import { endWait, quotaWaits } from "../domain/cessation.ts";
import { finalOf } from "../domain/finishing.ts";
import type { RunRepository } from "./ports.ts";
import type { Quotas } from "./quotas.ts";

export function createRetryQuota({
  runs,
  quotas,
  operatingCondition,
  wake,
}: {
  readonly runs: RunRepository;
  readonly quotas: Quotas;
  readonly operatingCondition: OperatingCondition;
  /** The loop has something new to do. */
  readonly wake: () => void;
}): RunControl["retryQuota"] {
  function read(run: string) {
    const found = runs.find(run);
    if (!found) throw new Error(`the run ${run} never started`);
    return found;
  }
  const waitsOf = (run: string) => quotaWaits(read(run));
  return async ({ run }) => {
    const final = finalOf(read(run));
    if (final) return final;
    if (waitsOf(run).length === 0) return { kind: "not-waiting" };
    const condition = await operatingCondition.check({ act: "accept" });

    // No `await` from here on: it may have gone on alone in the meantime.
    const waits = waitsOf(run);
    if (waits.length === 0) return { kind: "not-waiting" };
    if (condition.kind === "withheld") return { kind: "withheld" };
    // Whoever else waits for these models goes on at the next look at the queues.
    runs.update(
      run,
      (current) => waits.reduce((each, { position }) => endWait(each, position), current),
      waits.flatMap(({ waiting }) => waiting.models.map((each) => quotas.forgotten(each))),
    );
    wake();
    return { kind: "accepted" };
  };
}
