import type { Change } from "./change.ts";
import { confirmedTip, type Publication } from "./publication.ts";
import type { Linked } from "./pull-request.ts";

/** What the Factory has on GitHub for a unit. */
export type OwnPullRequest = {
  /** The last commit that it confirmed in the branch, which every sending expects there. null: none yet. */
  readonly tip: string | null;
  /** The only one that the unit ever has. null: none yet. */
  readonly linked: Linked | null;
};
export const noPullRequest: OwnPullRequest = { tip: null, linked: null };

/** With what the publications of the unit, all of them, already confirmed. The same value when there is nothing new. */
export function settledWith(
  own: OwnPullRequest,
  publications: readonly Publication[],
  change: Pick<Change, "versions">,
): OwnPullRequest {
  const tip = confirmedTip(publications, change);
  const links = publications.flatMap(({ pullRequest }) => pullRequest?.linked ?? []);
  const linked = own.linked ?? links[0] ?? null;
  return tip === own.tip && linked === own.linked ? own : { tip, linked };
}
