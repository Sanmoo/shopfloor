import type { ChangeSituation } from "../api/change-situation.ts";
import type { ReadinessSituation } from "../api/readiness-situation.ts";
import type { Change } from "../domain/change.ts";
import { type Comment, noComment, pendingComment, shownOf } from "../domain/comment.ts";
import {
  noPullRequest,
  type OwnPullRequest,
  pendingMerge,
  settledWith,
} from "../domain/own-pull-request.ts";
import { pendingIn, type Publication } from "../domain/publication.ts";
import { changeNow, readinessNow } from "../domain/situation.ts";
import type {
  ChangeRepository,
  CommentRepository,
  OwnPullRequestRepository,
  PublicationRepository,
} from "./ports.ts";

type Records = {
  readonly unit: string;
  readonly change: Change;
  readonly own: OwnPullRequest;
  readonly publications: readonly Publication[];
  readonly comment: Comment;
};

/** From the records of the unit, all read at once: who asks in the middle of an operation gets what was true before or after each thing that it recorded. */
export function createSituations({
  changes,
  publications,
  pullRequests,
  comments,
  nextCycleAt,
  now,
}: {
  readonly changes: Pick<ChangeRepository, "read">;
  readonly publications: Pick<PublicationRepository, "readOfUnit">;
  readonly pullRequests: Pick<OwnPullRequestRepository, "read">;
  readonly comments: Pick<CommentRepository, "read">;
  /** When the pull requests are read again. null: nobody reads them. */
  readonly nextCycleAt: () => Promise<string | null>;
  readonly now: () => string;
}): { readonly changeSituation: ChangeSituation; readonly readinessSituation: ReadinessSituation } {
  const reading =
    <Known extends object>(knownOf: (records: Records) => Promise<Known>) =>
    async ({ unit }: { readonly unit: string }) => {
      const change = changes.read(unit);
      if (change === undefined) return { kind: "unknown-unit" } as const;
      const ofUnit = publications.readOfUnit(unit);
      const kept = pullRequests.read(unit) ?? noPullRequest;
      const comment = comments.read(unit) ?? noComment;
      const isBroken = ofUnit === "damaged" || kept === "damaged" || comment === "damaged";
      if (change === "damaged" || isBroken) return { kind: "unreadable" } as const;
      // A fall may have left there what is not here yet.
      const own = settledWith(kept, ofUnit, change);
      return {
        kind: "known",
        ...(await knownOf({ unit, change, own, publications: ofUnit, comment })),
      } as const;
    };
  return {
    changeSituation: {
      read: reading(async ({ unit, change, own, publications, comment }) => {
        const effects = [
          ...publications.flatMap((each) => pendingIn(each) ?? []),
          ...pendingComment(unit, comment, now()),
        ];
        const merge = pendingMerge(unit, own);
        return {
          ...changeNow(change, own),
          readAt: own.linked?.readAt ?? null,
          effects: merge ? [...effects, { ...merge, nextAt: await nextCycleAt() }] : effects,
        };
      }),
    },
    readinessSituation: {
      read: reading(async ({ unit, comment, ...around }) => ({
        ...readinessNow(around.own),
        comment: shownOf(unit, comment, around),
      })),
    },
  };
}
