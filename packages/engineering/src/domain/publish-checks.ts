import type { Change } from "./change.ts";
import { currentVersion } from "./delivery.ts";
import {
  absentAfterSending,
  authorizationInconclusive,
  branchChanged,
  branchNameTaken,
  emergencyInVersion,
  type Fact,
  foreignPullRequest,
  notAuthorized,
  nothingToPublish,
  pullRequestClosed,
  severalPullRequests,
  superseded,
  targetChanged,
  unitEnded,
  versionDamaged,
} from "./fact.ts";
import {
  confirmedTip,
  type Details,
  type End,
  hasLeft,
  type Publication,
  type Told,
} from "./publication.ts";
import { isOwn, type PullRequest } from "./pull-request.ts";

/** What has to change before the branch leaves. */
export type Problem = Extract<End, { readonly kind: "held" | "waits" | "withheld" }>;

/** What the other modules answer, right before a sending. */
export type Leave = {
  readonly isWithheld: boolean;
  readonly authorization:
    | { readonly kind: "yes" | "inconclusive" }
    | { readonly kind: "no"; readonly reason: string };
};

/** What one look at GitHub shows of the branch. `tip`: null without it. `inTheWay`: a reference that does not let it exist. */
export type Seen = {
  readonly tip: string | null;
  readonly inTheWay: string | null;
  readonly pullRequests: readonly PullRequest[];
};

const held = (fact: Fact, details: Details | null = null) =>
  ({ kind: "held", fact, details }) as const;
const waits = (fact: Fact) => ({ kind: "waits", fact }) as const;
const nameTaken = (reference: string | null): Told => ({
  fact: branchNameTaken,
  details: reference === null ? null : { kind: "reference", reference },
});

/** What can change at any moment, and is known here. The first one in the way wins. */
export function problemHere(
  change: Change,
  { run, asked: { version } }: Pick<Publication, "run" | "asked">,
  { isWithheld, authorization }: Leave,
): Problem | null {
  if (change.endedAt !== null) return held(unitEnded);
  if (change.overRuns.includes(run)) return held(superseded);
  if (isWithheld) return { kind: "withheld" };
  if (authorization.kind === "no") return held(notAuthorized(authorization.reason));
  if (authorization.kind === "inconclusive") return waits(authorizationInconclusive);
  if (version === null) return held(nothingToPublish);
  return version === currentVersion(change) ? null : held(superseded);
}

/** `emergencies`: the commits of the Factory between where the unit starts and the tip. */
export function problemInVersion(emergencies: readonly string[], isWhole: boolean): Problem | null {
  if (emergencies.length > 0) return held(emergencyInVersion);
  return isWhole ? null : held(versionDamaged);
}

function problemInPullRequests(
  { base }: Change,
  unit: string,
  pullRequests: readonly PullRequest[],
): Problem | null {
  const [own, ...others] = pullRequests.filter((each) => isOwn(each, unit));
  if (others.length > 0) return held(severalPullRequests);
  if (own && own.state !== "open") return held(pullRequestClosed);
  if (own && own.base !== base) return held(targetChanged(own.base));
  const foreign = pullRequests.find(
    (each) => each !== own && each.state === "open" && !each.isFromFork,
  );
  return foreign ? held(foreignPullRequest(foreign.number)) : null;
}

const referenceOf = ({ branch }: Change) => `refs/heads/${branch}`;

/** What is on GitHub before a sending. `ofUnit`: all the publications of the unit. null: the version may leave. */
export function endBefore(
  change: Change,
  { unit, asked: { version } }: Pick<Publication, "unit" | "asked">,
  ofUnit: readonly Publication[],
  { tip, inTheWay, pullRequests }: Seen,
): Problem | { readonly kind: "confirmed" } | null {
  const problem = problemInPullRequests(change, unit, pullRequests);
  if (problem) return problem;
  // Somebody sent the same commit.
  if (tip === version) return { kind: "confirmed" };
  const expected = confirmedTip(ofUnit);
  if (tip === expected) return inTheWay === null ? null : { kind: "held", ...nameTaken(inTheWay) };
  return expected === null && !hasLeft(ofUnit)
    ? { kind: "held", ...nameTaken(referenceOf(change)) }
    : held(branchChanged);
}

/** What became of a sending that nobody knows about. It only counts over `expected`: if it still arrives, the next look finds it. */
export function endAfter(version: string | null, expected: string | null, tip: string | null): End {
  if (tip === version) return { kind: "confirmed" };
  if (tip === expected) return { kind: "no-effect", fact: absentAfterSending, details: null };
  return { kind: "refused", fact: branchChanged, details: null };
}

/** GitHub says that this name, or a part of it, is of another reference. */
export const nameRefused = (reference: string | null): End => ({
  kind: "refused",
  ...nameTaken(reference),
});
