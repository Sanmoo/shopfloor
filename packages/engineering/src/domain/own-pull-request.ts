import type { Change } from "./change.ts";
import { landed, type Landing, type Merge, newMerge } from "./merge.ts";
import { confirmedTip, type Publication } from "./publication.ts";
import type { Linked } from "./pull-request.ts";

/** `state` and `url` are of the last reading. `readAt`: when it left. null: none did since it was linked. */
export type Observed = Linked & {
  readonly readAt: string | null;
  /** null: nobody merged it. */
  readonly merge: Merge | null;
};
/** What the Factory has on GitHub for a unit. */
export type OwnPullRequest = {
  /** The last commit that it confirmed in the branch, which every sending expects there. null: none yet. */
  readonly tip: string | null;
  /** The only one that the unit ever has. null: none yet. */
  readonly linked: Observed | null;
};
export const noPullRequest: OwnPullRequest = { tip: null, linked: null };

/** Somebody may have merged it before the Factory saw that it was there. Then, nobody knows more than when it was due. */
const linkedBy = ({ dueAt, ...link }: Linked & { readonly dueAt: string }): Observed => ({
  ...link,
  readAt: null,
  merge: link.state === "merged" ? newMerge(dueAt) : null,
});

/** With what the publications of the unit, all of them, already confirmed. The same value when there is nothing new. */
export function settledWith(
  own: OwnPullRequest,
  publications: readonly Publication[],
  change: Pick<Change, "versions">,
): OwnPullRequest {
  const tip = confirmedTip(publications, change);
  const [link] = publications.flatMap(({ pullRequest }) =>
    pullRequest?.linked ? { ...pullRequest.linked, dueAt: pullRequest.dueAt } : [],
  );
  const linked = own.linked ?? (link ? linkedBy(link) : null);
  return tip === own.tip && linked === own.linked ? own : { tip, linked };
}

/** What a reading shows of the pull request. `sentAt`: when it left. `landing`: null without a merge, or when GitHub does not say its commit. */
export type Sighting = Pick<Linked, "url" | "state"> & {
  readonly sentAt: string;
  readonly landing: Landing | null;
};

/** After a reading. The same value when it teaches nothing: what is known is newer, or it denies a merge, which GitHub never undoes. Nor after the outcome of the merge. */
export function observed(known: Observed, sighting: Sighting, now: string): Observed {
  const { sentAt, url, state, landing } = sighting;
  const { readAt, merge } = known;
  if (merge !== null && merge.outcome !== null) return known;
  // One from the future was kept before the clock went back. It would refuse every reading until then.
  const isNewer = readAt === null || readAt > now || sentAt > readAt;
  const isDenied = known.state === "merged" && state !== "merged";
  if (!isNewer || isDenied) return known;
  const isMerged = state === "merged";
  const next = isMerged ? { ...landed(merge ?? newMerge(sentAt), landing), checkedAt: null } : null;
  return { ...known, url, state, readAt: sentAt, merge: next };
}

/** What is still to be done about the merge. `seek`: to look for its commit in the target, after this reading. */
export function dueOf({
  merge,
  readAt,
}: Observed):
  | { readonly kind: "seek"; readonly readAt: string; readonly landing: Landing }
  | { readonly kind: "tell"; readonly outcome: NonNullable<Merge["outcome"]> }
  | null {
  if (merge === null || merge.isTold) return null;
  const { outcome, landing, soughtAt } = merge;
  if (outcome !== null) return { kind: "tell", outcome };
  // Each reading has it looked for once.
  return landing === null || readAt === null || soughtAt === readAt
    ? null
    : { kind: "seek", readAt, landing };
}

export const effectOf = (unit: string) => `${unit}/integration`;
/** While nobody knows into which branch it was merged. */
export function pendingMerge(unit: string, { linked }: OwnPullRequest) {
  if (!linked?.merge || linked.merge.outcome !== null) return null;
  const { seenAt, checkedAt } = linked.merge;
  return {
    effect: effectOf(unit),
    type: "integration",
    since: seenAt,
    lastCheckedAt: checkedAt ?? linked.readAt,
  } as const;
}
