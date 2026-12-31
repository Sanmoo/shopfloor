import type { Change, Loss } from "./change.ts";
import { type Fact, lossAccepted, nestedLost, sandboxVanished, stashLost } from "./fact.ts";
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
export function changeNow({ versions, occurrences, loose, episodes }: Change) {
  const points = occurrences.flatMap((each) => each.points.map(({ commit }) => commit));
  return {
    versions: versions.map((version, index) => ({ number: index + 1, ...version })),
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
