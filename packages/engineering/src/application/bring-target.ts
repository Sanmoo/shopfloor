import { type Change, identified, isWorkKept } from "../domain/change.ts";
import { copyFailed, type Fact, noAccess, targetMissing, versionDamaged } from "../domain/fact.ts";
import type { Repository } from "../domain/repository.ts";
import type { Copies } from "./copies.ts";
import type { ChangeRepository, LocalRepositories, RepositoryRecords, Targets } from "./ports.ts";

/** Brings the branch that the unit starts from, as it is now on GitHub. The answer comes after the unit has a reference to the commit. */
export type BringTarget = (
  unit: string,
) => Promise<
  | { readonly kind: "kept"; readonly commit: string }
  | { readonly kind: "blocked"; readonly fact: Fact }
  | { readonly kind: "inconclusive" }
>;

export function createBringTarget(deps: {
  readonly changes: Pick<ChangeRepository, "find" | "update">;
  readonly records: RepositoryRecords;
  readonly targets: Targets;
  readonly repositories: Pick<LocalRepositories, "has" | "fetch">;
  readonly copies: Pick<Copies, "ask">;
  /** Of the module. */
  readonly stopping: AbortSignal;
}): BringTarget {
  const { changes, records, targets, repositories, copies, stopping } = deps;
  const inconclusive = { kind: "inconclusive" } as const;
  const blocked = (fact: Fact) => ({ kind: "blocked", fact }) as const;

  /** Records which repository the unit is of, and the name it has now. */
  function note(unit: string, { identity }: Change, found: Omit<Repository, "pending">) {
    const { number, node } = found;
    if (identity === null) changes.update(unit, (current) => identified(current, { number, node }));
    records.save({ ...found, pending: records.find(number)?.pending ?? null });
  }

  function answerTo(fetched: Awaited<ReturnType<LocalRepositories["fetch"]>>) {
    if (fetched.kind === "damaged") return blocked(versionDamaged);
    return fetched.kind === "kept" ? fetched : inconclusive;
  }

  async function bring(unit: string, change: Change) {
    const { repository, base: branch, identity } = change;
    const found = await targets.find({ repository, node: identity && identity.node, branch });
    if (found.kind === "inconclusive") return inconclusive;
    if (found.kind === "no-access") return blocked(noAccess);
    if (found.kind === "target-missing") return blocked(targetMissing(branch));

    note(unit, change, found.repository);
    const { number, name } = found.repository;
    const copy = repositories.has(number) ? "copied" : await copies.ask(number, branch);
    if (copy !== "copied") return copy === "failing" ? blocked(copyFailed) : inconclusive;
    const fetched = await repositories.fetch({ number, name, branch, unit, signal: stopping });
    return answerTo(fetched);
  }

  const isGone = ({ identity }: Change) => identity !== null && !repositories.has(identity.number);

  return async (unit) => {
    const change = changes.find(unit);
    if (change === undefined) throw new Error(`the unit ${unit} does not exist`);
    // What the agents left would not come again from GitHub.
    if (isWorkKept(change) && isGone(change)) return blocked(versionDamaged);
    return await bring(unit, change);
  };
}
