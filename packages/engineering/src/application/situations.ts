import type { ChangeSituation, KnownChange } from "../api/change-situation.ts";
import type { KnownReadiness, ReadinessSituation } from "../api/readiness-situation.ts";
import type { Change } from "../domain/change.ts";
import { noPullRequest, type OwnPullRequest, settledWith } from "../domain/own-pull-request.ts";
import { pendingIn, type Publication } from "../domain/publication.ts";
import { changeNow, readinessNow } from "../domain/situation.ts";
import type { ChangeRepository, OwnPullRequestRepository, PublicationRepository } from "./ports.ts";

type Records = {
  readonly change: Change;
  readonly own: OwnPullRequest;
  readonly publications: readonly Publication[];
};

/** From the records of the unit, all read at once: who asks in the middle of an operation gets what was true before or after each thing that it recorded. */
export function createSituations({
  changes,
  publications,
  pullRequests,
}: {
  readonly changes: Pick<ChangeRepository, "read">;
  readonly publications: Pick<PublicationRepository, "readOfUnit">;
  readonly pullRequests: Pick<OwnPullRequestRepository, "read">;
}): { readonly changeSituation: ChangeSituation; readonly readinessSituation: ReadinessSituation } {
  const reading =
    <Known extends object>(knownOf: (records: Records) => Known) =>
    async ({ unit }: { readonly unit: string }) => {
      const change = changes.read(unit);
      if (change === undefined) return { kind: "unknown-unit" } as const;
      const ofUnit = publications.readOfUnit(unit);
      const kept = pullRequests.read(unit) ?? noPullRequest;
      if (change === "damaged" || ofUnit === "damaged" || kept === "damaged")
        return { kind: "unreadable" } as const;
      // A fall may have left there what is not here yet.
      const own = settledWith(kept, ofUnit, change);
      return { kind: "known", ...knownOf({ change, own, publications: ofUnit }) } as const;
    };
  return {
    changeSituation: {
      read: reading(({ change, own, publications }): KnownChange & { readonly readAt: null } => ({
        ...changeNow(change, own),
        // Nobody reads the pull request again yet.
        readAt: null,
        effects: publications.flatMap((each) => pendingIn(each) ?? []),
      })),
    },
    readinessSituation: {
      read: reading(({ own }): KnownReadiness => ({
        ...readinessNow(own),
        // Nobody writes it yet.
        comment: { state: "none", cause: null },
      })),
    },
  };
}
