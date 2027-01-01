import type { ChangeSituation } from "../api/change-situation.ts";
import type { KnownReadiness, ReadinessSituation } from "../api/readiness-situation.ts";
import type { Change } from "../domain/change.ts";
import {
  noPullRequest,
  type OwnPullRequest,
  pendingMerge,
  settledWith,
} from "../domain/own-pull-request.ts";
import { pendingIn, type Publication } from "../domain/publication.ts";
import { changeNow, readinessNow } from "../domain/situation.ts";
import type { ChangeRepository, OwnPullRequestRepository, PublicationRepository } from "./ports.ts";

type Records = {
  readonly unit: string;
  readonly change: Change;
  readonly own: OwnPullRequest;
  readonly publications: readonly Publication[];
};

/** From the records of the unit, all read at once: who asks in the middle of an operation gets what was true before or after each thing that it recorded. */
export function createSituations({
  changes,
  publications,
  pullRequests,
  nextCycleAt,
}: {
  readonly changes: Pick<ChangeRepository, "read">;
  readonly publications: Pick<PublicationRepository, "readOfUnit">;
  readonly pullRequests: Pick<OwnPullRequestRepository, "read">;
  /** When the pull requests are read again. null: nobody reads them. */
  readonly nextCycleAt: () => Promise<string | null>;
}): { readonly changeSituation: ChangeSituation; readonly readinessSituation: ReadinessSituation } {
  const reading =
    <Known extends object>(knownOf: (records: Records) => Promise<Known>) =>
    async ({ unit }: { readonly unit: string }) => {
      const change = changes.read(unit);
      if (change === undefined) return { kind: "unknown-unit" } as const;
      const ofUnit = publications.readOfUnit(unit);
      const kept = pullRequests.read(unit) ?? noPullRequest;
      if (change === "damaged" || ofUnit === "damaged" || kept === "damaged")
        return { kind: "unreadable" } as const;
      // A fall may have left there what is not here yet.
      const own = settledWith(kept, ofUnit, change);
      return {
        kind: "known",
        ...(await knownOf({ unit, change, own, publications: ofUnit })),
      } as const;
    };
  return {
    changeSituation: {
      read: reading(async ({ unit, change, own, publications }) => {
        const effects = publications.flatMap((each) => pendingIn(each) ?? []);
        const merge = pendingMerge(unit, own);
        return {
          ...changeNow(change, own),
          readAt: own.linked?.readAt ?? null,
          effects: merge ? [...effects, { ...merge, nextAt: await nextCycleAt() }] : effects,
        };
      }),
    },
    readinessSituation: {
      read: reading(async ({ own }): Promise<KnownReadiness> => ({
        ...readinessNow(own),
        // Nobody writes it yet.
        comment: { state: "none", cause: null },
      })),
    },
  };
}
