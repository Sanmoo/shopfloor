import type { ChangeAroundActivity } from "@factory/execution/api/change-around-activity";
import { type Change, isWorkKept } from "../domain/change.ts";
import type { BringTarget } from "./bring-target.ts";
import type { ChangeRepository, CommittedFiles, LocalRepositories } from "./ports.ts";

export function createCopyCode({
  changes,
  repositories,
  bringTarget,
  committedFiles,
}: {
  readonly changes: Pick<ChangeRepository, "find">;
  readonly repositories: Pick<LocalRepositories, "has" | "keep" | "check">;
  readonly bringTarget: BringTarget;
  readonly committedFiles: Pick<CommittedFiles, "writeAll">;
}): ChangeAroundActivity["copyCode"] {
  /** Its folder is gone, and the code is already in the sandbox: nobody else would ask for it again. */
  async function comesAgain(unit: string, change: Change) {
    const brought = await bringTarget(unit);
    if (brought.kind === "blocked" && isWorkKept(change))
      throw new Error(`the repository of the unit ${unit} is gone, with the work that it kept`);
    return brought.kind === "kept";
  }

  // A unit has only one repository, and the name that comes in the request may be an old one.
  return async ({ unit, commit, into }) => {
    const change = changes.find(unit);
    if (!change?.identity) throw new Error(`the unit ${unit} has no code`);
    const { number } = change.identity;
    if (!repositories.has(number) && !(await comesAgain(unit, change)))
      return { kind: "inconclusive" };
    // It may have gone and come back for another unit. Only where the code started came from GitHub.
    if (commit === change.startCommit) await repositories.keep({ number, unit, commit });
    // Down to the commit itself: what is missing before it does not change its files.
    const kept = await repositories.check({ number, unit, commit, startCommit: commit });
    const written =
      kept.kind === "whole" ? await committedFiles.writeAll({ number, commit, into }) : kept;
    if (written.kind === "damaged")
      throw new Error(`the unit ${unit} does not have the commit ${commit}, whole`);
    return { kind: written.kind === "written" ? "copied" : "inconclusive" };
  };
}
