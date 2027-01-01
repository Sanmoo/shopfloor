import { noPullRequest, type OwnPullRequest, settledWith } from "../domain/own-pull-request.ts";
import type { ChangeRepository, OwnPullRequestRepository, PublicationRepository } from "./ports.ts";

/**
 * Gives to the pull request of a unit what its publications confirmed, and answers it. Who comes after a fall between the two does it first:
 * what a publication confirmed is in it for good.
 */
export function createSettle({
  changes,
  publications,
  pullRequests,
}: {
  readonly changes: Pick<ChangeRepository, "find">;
  readonly publications: Pick<PublicationRepository, "ofUnit">;
  readonly pullRequests: Pick<OwnPullRequestRepository, "find" | "save">;
}) {
  return (unit: string): OwnPullRequest => {
    const known = pullRequests.find(unit) ?? noPullRequest;
    const own = settledWith(known, publications.ofUnit(unit), changes.find(unit)!);
    if (own !== known) pullRequests.save(unit, own);
    return own;
  };
}
