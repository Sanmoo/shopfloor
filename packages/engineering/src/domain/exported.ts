import type { Change } from "./change.ts";
import { currentVersion, progressOf } from "./delivery.ts";

export type Role = "version" | "progress" | "loose";

/** What each commit is, of the ones that the records say that are kept. One that is two things is the first of them. */
export function rolesIn(change: Change): ReadonlyMap<string, Role> {
  const { loose, occurrences } = change;
  const points = occurrences.flatMap((each) => each.points);
  const refused = points.filter(({ refusal }) => refusal !== null);
  const open = occurrences.filter(({ isOpen }) => isOpen);
  const all: readonly (readonly [Role, readonly (string | undefined | null)[]])[] = [
    ["version", [currentVersion(change)]],
    ["progress", open.map((each) => progressOf(each)?.commit)],
    ["loose", [...loose, ...refused.map(({ commit }) => commit)]],
  ];
  const roles = new Map<string, Role>();
  for (const [role, commits] of all)
    for (const commit of commits) if (commit && !roles.has(commit)) roles.set(commit, role);
  return roles;
}
