import type { Change } from "./change.ts";
import { confirmedTip, type Publication } from "./publication.ts";
import type { Linked } from "./pull-request.ts";

/** `state` and `url` are of the last reading. `readAt`: when it left. null: none did since it was linked. */
export type Observed = Linked & { readonly readAt: string | null };
/** What the Factory has on GitHub for a unit. */
export type OwnPullRequest = {
  /** The last commit that it confirmed in the branch, which every sending expects there. null: none yet. */
  readonly tip: string | null;
  /** The only one that the unit ever has. null: none yet. */
  readonly linked: Observed | null;
};
export const noPullRequest: OwnPullRequest = { tip: null, linked: null };

/** With what the publications of the unit, all of them, already confirmed. The same value when there is nothing new. */
export function settledWith(
  own: OwnPullRequest,
  publications: readonly Publication[],
  change: Pick<Change, "versions">,
): OwnPullRequest {
  const tip = confirmedTip(publications, change);
  const [link] = publications.flatMap(({ pullRequest }) => pullRequest?.linked ?? []);
  const linked = own.linked ?? (link ? { ...link, readAt: null } : null);
  return tip === own.tip && linked === own.linked ? own : { tip, linked };
}

/** What a reading shows of the pull request. `sentAt`: when it left. */
export type Sighting = Pick<Linked, "url" | "state"> & { readonly sentAt: string };

/** After a reading. The same value when it teaches nothing: what is known is newer, or it denies a merge, which GitHub never undoes. */
export function observed(known: Observed, { sentAt, url, state }: Sighting, now: string): Observed {
  const { readAt } = known;
  // One from the future was kept before the clock went back. It would refuse every reading until then.
  const isNewer = readAt === null || readAt > now || sentAt > readAt;
  const isDenied = known.state === "merged" && state !== "merged";
  return isNewer && !isDenied ? { ...known, url, state, readAt: sentAt } : known;
}
