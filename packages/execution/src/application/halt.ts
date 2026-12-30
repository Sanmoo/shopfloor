import type { RunRepository, Supervisors } from "./ports.ts";

/** Changes a run. When it returns, nobody attends any more the agents of it that have to end, even if they take long to stop. */
export function changeAndHalt(
  { runs, supervisors }: { readonly runs: RunRepository; readonly supervisors: Supervisors },
  run: string,
  decide: Parameters<RunRepository["update"]>[1],
): void {
  runs.update(run, decide);
  for (const { id, end } of runs.find(run)!.invocations) if (end) supervisors.get(id)?.halt();
}
