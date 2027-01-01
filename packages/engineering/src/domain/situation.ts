import type { Change, Loss } from "./change.ts";
import { type Fact, lossAccepted, nestedLost, sandboxVanished, stashLost } from "./fact.ts";
import { integrationOf } from "./merge.ts";
import type { OwnPullRequest } from "./own-pull-request.ts";
import { isLost } from "./preservation.ts";

/** One for each cause. None: all that went with the sandbox was found here, and nobody gave it up. */
function causesOf(loss: Loss) {
  const { at, isDiscarded, commits: lost, isDataMissing: dataMissing, hasStash, nested } = loss;
  const only = (cause: Fact) => ({ at, cause, lost: [], dataMissing: false });
  const cause = isDiscarded ? lossAccepted : sandboxVanished;
  return [
    ...(isDiscarded || isLost(loss) ? [{ at, cause, lost, dataMissing }] : []),
    ...(hasStash ? [only(stashLost)] : []),
    ...(nested.total > 0 ? [only(nestedLost(nested))] : []),
  ];
}

/** What anyone may say of the code of the unit now. */
export function changeNow(
  { versions, occurrences, loose, episodes }: Change,
  { tip, linked }: OwnPullRequest,
) {
  const points = occurrences.flatMap((each) => each.points.map(({ commit }) => commit));
  return {
    versions: versions.map((version, index) => ({ number: index + 1, ...version })),
    publishedVersion: versions.findIndex((version) => version.tip === tip) + 1 || null,
    pullRequest: linked && { number: linked.number, url: linked.url },
    points: [...new Set([...points, ...loose])],
    episodes: episodes
      .filter(({ isOpen }) => isOpen)
      .map(({ id: episode, openedAt, cause, lastTriedAt }) => ({
        episode,
        openedAt,
        cause,
        lastTriedAt,
      })),
    losses: occurrences.flatMap((each) => each.losses.flatMap(causesOf)),
  };
}

/** What anyone may say of its pull request now. */
export function readinessNow({ linked }: OwnPullRequest) {
  if (!linked) return { state: "none", integration: { kind: "no-pull-request" } } as const;
  const { state, merge } = linked;
  return state === "merged"
    ? ({ state: "integrated", integration: integrationOf(merge!) } as const)
    : { state, integration: { kind: state } };
}
