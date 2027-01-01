import type { Work } from "../domain/work/work.ts";
import type { WorkRepository } from "./ports.ts";

/** Throws if it cannot be read: the work loop tells, and only this Work waits. */
export function readWork(works: WorkRepository, unit: string): Work {
  const work = works.find(unit);
  if (work === undefined || work === "damaged") throw new Error(`the Work ${unit} cannot be read`);
  return work;
}

/** Writes nothing when `decide` answers with the same Work. */
export function changeWork(
  works: WorkRepository,
  unit: string,
  decide: (current: Work) => Work,
): void {
  const work = readWork(works, unit);
  if (decide(work) !== work) works.update(unit, decide);
}
