import type { Change } from "../domain/change.ts";

/** By the unit. */
export type ChangeRepository = {
  /** Throws when the record is damaged. */
  find(unit: string): Change | undefined;
  /** Whether a unit of that repository has the name, also when its record is damaged. */
  isNameTaken(change: Pick<Change, "repository" | "branch">): boolean;
  /** Throws if the unit exists, or if another one of the repository has the name of the branch. */
  create(unit: string, change: Change): void;
  /** Throws if the unit does not exist. */
  update(unit: string, decide: (current: Change) => Change): void;
  /** The units whose record cannot be read. */
  damaged(): readonly string[];
};
