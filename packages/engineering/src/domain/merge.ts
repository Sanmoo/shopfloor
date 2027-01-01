import type { Integration } from "../api/types.ts";

/** What GitHub says of a merge. `branch`: where the pull request went to. `repository`: `owner/name`, as it was then. */
export type Landing = {
  readonly commit: string;
  readonly branch: string;
  readonly repository: string;
};
/** Somebody merged the pull request of a unit. */
export type Merge = {
  /** When the first reading that showed it left. */
  readonly seenAt: string;
  /** null: GitHub did not say yet which commit it is. */
  readonly landing: Landing | null;
  /** The last reading whose commit was looked for in the target. */
  readonly soughtAt: string | null;
  /** The reading of the first time that the target did not have the commit. */
  readonly missedAt: string | null;
  /** Once it is known, nothing changes it. */
  readonly outcome: "integrated" | "integrated-elsewhere" | null;
  /** Steering knows the outcome. */
  readonly isTold: boolean;
  /** The team asked for one more reading. */
  readonly isToCheck: boolean;
  /** When that one ended, whatever it showed. null: another one came since, or nobody asked. */
  readonly checkedAt: string | null;
};

const prefix = "unit/";
/** In the work loop. */
export const objectOf = (unit: string) => `${prefix}${unit}`;
/** null: the object is not of a unit. */
export const unitIn = (object: string) =>
  object.startsWith(prefix) ? object.slice(prefix.length) : null;

export const newMerge = (seenAt: string): Merge => ({
  seenAt,
  landing: null,
  soughtAt: null,
  missedAt: null,
  outcome: null,
  isTold: false,
  isToCheck: false,
  checkedAt: null,
});
/** The team asks for one more reading. */
export const toCheck = (merge: Merge): Merge => ({ ...merge, isToCheck: true });
/** And it ended. */
export const checked = (merge: Merge, checkedAt: string): Merge => ({
  ...merge,
  isToCheck: false,
  checkedAt,
});

/** With what one more reading says of it. */
export function landed(merge: Merge, landing: Landing | null): Merge {
  if (landing === null) return merge;
  const isSame = landing.commit === merge.landing?.commit;
  return { ...merge, landing, missedAt: isSame ? merge.missedAt : null };
}

/** What `target`, the branch where it should go to, showed. `readAt`: the reading that it comes after. `cycle`: when the last one began, before the target came. */
export type Search = {
  readonly target: string;
  readonly commit: string;
  readonly readAt: string;
  readonly cycle: string | null;
  readonly has: "yes" | "no" | "failed";
};

/** In a cycle that began after the first time. */
const isOfAnother = ({ readAt, cycle }: Search, missedAt: string): boolean =>
  cycle !== null && cycle <= readAt && cycle > missedAt;

/** Of the target itself, `git` may still bring an old tip, for as long as GitHub takes, or somebody took the commit out of it. */
export const canDeny = (branch: string, target: string): boolean => branch !== target;

/** After a search. Only a target that has the commit proves the merge there; only one that does not, twice, denies it, and only if GitHub says another branch. */
export function sought(merge: Merge, search: Search): Merge {
  const { readAt, has } = search;
  if (merge.outcome !== null || merge.landing?.commit !== search.commit) return merge;
  const next = { ...merge, soughtAt: readAt };
  if (has === "yes") return { ...next, outcome: "integrated" };
  if (has === "failed" || !canDeny(merge.landing.branch, search.target)) return next;
  const { missedAt } = merge;
  // One from the future was kept before the clock went back.
  if (missedAt === null || missedAt > readAt) return { ...next, missedAt: readAt };
  return isOfAnother(search, missedAt) ? { ...next, outcome: "integrated-elsewhere" } : next;
}

export function integrationOf({ outcome, landing }: Merge): Integration {
  if (outcome === "integrated-elsewhere") return { kind: outcome, branch: landing!.branch };
  return { kind: outcome ?? "undetermined" };
}
