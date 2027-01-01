import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { ObservedIntegration } from "../api/observed-integration.ts";
import { canDeny, type Landing, objectOf, type Search, sought, unitIn } from "../domain/merge.ts";
import { dueOf } from "../domain/own-pull-request.ts";
import { createInTurn } from "./in-turn.ts";
import type {
  ChangeRepository,
  CycleRecords,
  LocalRepositories,
  OwnPullRequestRepository,
} from "./ports.ts";

export type Determine = ReturnType<typeof createDetermine>;

/** Finds out whether the target has what somebody merged, and tells it to Steering. */
export function createDetermine(deps: {
  readonly changes: Pick<ChangeRepository, "find">;
  readonly pullRequests: Pick<OwnPullRequestRepository, "find" | "save" | "unsettled">;
  readonly cycles: Pick<CycleRecords, "find">;
  readonly repositories: Pick<LocalRepositories, "has" | "fetch" | "includes">;
  readonly operatingCondition: OperatingCondition;
  readonly observedIntegration: ObservedIntegration;
  readonly wake: (object: string) => void;
}) {
  const { changes, pullRequests, cycles, repositories, wake } = deps;
  const inTurn = createInTurn();
  const linkedOf = (unit: string) => pullRequests.find(unit)!.linked!;

  /** The target comes now: after the reading that showed the merge. */
  async function look(
    unit: string,
    { commit, branch: into, repository: name }: Landing,
    signal: AbortSignal,
  ): Promise<Search["has"]> {
    const { identity, base: branch } = changes.find(unit)!;
    const { number } = identity!;
    // What the agents left would not come again from GitHub: nobody makes another copy here.
    if (!repositories.has(number)) return "failed";
    // After a long stop, many may have been merged into the same one.
    return await inTurn(String(number), async () => {
      const fetched = await repositories.fetch({ number, name, branch, unit: null, signal });
      if (fetched.kind !== "kept") return "failed";
      const what = { number, tip: fetched.commit, commit, canDeny: canDeny(into, branch), signal };
      return (await repositories.includes(what)).kind;
    });
  }

  /** After the last reading. Without a merge whose outcome is missing, does nothing. */
  async function seek(unit: string, signal: AbortSignal): Promise<void> {
    const due = dueOf(linkedOf(unit));
    if (due?.kind !== "seek") return;
    const { readAt, landing } = due;
    const cycle = cycles.find().startedAt;
    const has = await look(unit, landing, signal);
    // The stop cut it: the next start does it again.
    if (signal.aborted) return;
    const own = pullRequests.find(unit)!;
    const { commit } = landing;
    const { base: target } = changes.find(unit)!;
    const merge = sought(own.linked!.merge!, { target, commit, readAt, cycle, has });
    pullRequests.save(unit, { ...own, linked: { ...own.linked!, merge } });
    wake(objectOf(unit));
  }

  async function follow(unit: string, signal: AbortSignal) {
    const { kind } = await deps.operatingCondition.check({ act: "observe" });
    if (kind === "withheld") return { waitSeconds: 60 };
    await seek(unit, signal);
    return undefined;
  }

  async function tell(unit: string): Promise<void> {
    const { number: pullRequest, merge } = linkedOf(unit);
    const fact = { unit, pullRequest };
    if (merge!.outcome === "integrated") await deps.observedIntegration.integrated(fact);
    else {
      const { branch } = merge!.landing!;
      await deps.observedIntegration.integratedElsewhere({ ...fact, branch });
    }
    const own = pullRequests.find(unit)!;
    const told = { ...own.linked!.merge!, isTold: true };
    pullRequests.save(unit, { ...own, linked: { ...own.linked!, merge: told } });
  }

  return {
    seek,
    isOf: (object: string) => unitIn(object) !== null,
    objects: () => pullRequests.unsettled().map(objectOf),
    plan(object: string) {
      const unit = unitIn(object)!;
      const due = dueOf(linkedOf(unit));
      if (due === null) return { due: [] };
      const operation =
        due.kind === "seek"
          ? {
              name: "follow",
              mark: due.readAt,
              run: (signal: AbortSignal) => follow(unit, signal),
            }
          : { name: "deliver-integration", mark: due.outcome, run: () => tell(unit) };
      return { due: [operation] };
    },
  };
}
