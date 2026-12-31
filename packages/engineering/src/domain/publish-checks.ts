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
  workflowNotAllowed,
} from "./fact.ts";
import type { OwnPullRequest } from "./own-pull-request.ts";
import { type Details, type End, hasLeft, type Publication, type Told } from "./publication.ts";
import { isOwn, type PullRequest } from "./pull-request.ts";

/** What has to change before anything leaves. */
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

/** The pull requests of the branch, by who opened them. */
function sortedOut(unit: string, { pullRequests }: Seen, own?: OwnPullRequest) {
  const isMarked = (each: PullRequest) => isOwn(each, unit) || each.node === own?.linked?.node;
  const marked = pullRequests.filter(isMarked);
  // No other unit has this branch: without a marker, somebody wrote the description again.
  const isMine = (each: PullRequest) =>
    marked.length > 0 ? marked.includes(each) : each.isByFactory && !each.isFromFork;
  const isInTheWay = (each: PullRequest) =>
    !isMine(each) && each.state === "open" && !each.isFromFork;
  return { mine: pullRequests.filter(isMine), others: pullRequests.filter(isInTheWay) };
}

const linkedTo = ({ branch }: Change, { number, node, url, state }: PullRequest): End => ({
  kind: "linked",
  branch,
  pullRequest: { number, node, url, state },
});

const referenceOf = ({ branch }: Change) => `refs/heads/${branch}`;
/** Until then, GitHub may still show the branch as it was before the sending. */
const longestDelay = { minutes: 1 };

function problemInPullRequests(
  { base }: Change,
  { mine: [first, another], others: [other] }: ReturnType<typeof sortedOut>,
): Problem | null {
  if (another) return held(severalPullRequests);
  if (first && first.state !== "open") return held(pullRequestClosed);
  if (first && first.base !== base) return held(targetChanged(first.base));
  return other ? held(foreignPullRequest(other.number)) : null;
}

/** Of the branch, before it leaves. */
function endBeforeBranch(
  change: Change,
  version: string | null,
  { own, ofUnit }: Known,
  { tip, inTheWay }: Seen,
): End | null {
  // Somebody sent the same commit.
  if (tip === version) return { kind: "confirmed" };
  if (tip === own.tip) return inTheWay === null ? null : { kind: "held", ...nameTaken(inTheWay) };
  return own.tip === null && !hasLeft(ofUnit)
    ? { kind: "held", ...nameTaken(referenceOf(change)) }
    : held(branchChanged);
}

/** What the records have of the unit. `ofUnit`: all its publications. */
type Known = { readonly own: OwnPullRequest; readonly ofUnit: readonly Publication[] };
/** What is on GitHub before a sending, and what it already ends. null: what is missing may leave. */
export function endBefore(
  change: Change,
  { unit, asked: { version }, branch }: Pick<Publication, "unit" | "asked" | "branch">,
  known: Known,
  seen: Seen,
  now: string,
): End | null {
  const found = sortedOut(unit, seen, known.own);
  const problem = problemInPullRequests(change, found);
  if (problem) return problem;
  if (branch.confirmedAt === null) return endBeforeBranch(change, version, known, seen);
  const [own] = found.mine;
  if (own) return linkedTo(change, own);
  if (seen.tip === version) return null;
  const shownUntil = Temporal.Instant.from(branch.confirmedAt).add(longestDelay);
  return Temporal.Instant.compare(now, shownUntil) < 0 ? waits(branchChanged) : held(branchChanged);
}

/** `path`: a workflow that the version changes. `targets`: of the Definition that is applied now. */
export function problemInWorkflow(
  { repository, asked }: Change,
  path: string,
  targets: Readonly<
    Record<string, { readonly repository: string; readonly changesWorkflows: boolean }>
  >,
): Problem | null {
  const isTheSame = (each: { readonly repository: string }) =>
    each.repository.toLowerCase() === repository.toLowerCase();
  const target = Object.values(targets).find(isTheSame) ?? targets[asked.target];
  return target?.changesWorkflows ? null : held(workflowNotAllowed(path));
}

/** What became of a sending that nobody knows about. It only counts over `expected`: if it still arrives, the next look finds it. */
export function endAfter(version: string | null, expected: string | null, tip: string | null): End {
  if (tip === version) return { kind: "confirmed" };
  if (tip === expected) return { kind: "no-effect", fact: absentAfterSending, details: null };
  return { kind: "refused", fact: branchChanged, details: null };
}

/**
 * What became of a pull request that nobody knows about, from a reading of all of them that began at `since`. `alreadyExists`: GitHub did not
 * create it, because the branch has one.
 */
export function endAfterOpening(
  change: Change,
  unit: string,
  seen: Seen,
  { since, alreadyExists }: { readonly since: string; readonly alreadyExists: boolean },
): End {
  const isToTheTarget = ({ base }: PullRequest) => base === change.base;
  const { mine, others } = sortedOut(unit, seen);
  const found = mine.find(isToTheTarget);
  if (found) return linkedTo(change, found);
  // It is there: to say that it is not would be false.
  const [elsewhere] = mine;
  if (elsewhere) return { kind: "refused", fact: targetChanged(elsewhere.base), details: null };
  const other = alreadyExists ? others.find(isToTheTarget) : undefined;
  if (other) return { kind: "refused", fact: foreignPullRequest(other.number), details: null };
  // It is there, and GitHub does not show it yet.
  return alreadyExists ? { kind: "unread" } : { kind: "absent", since };
}

/** GitHub says that this name, or a part of it, is of another reference. */
export const nameRefused = (reference: string | null): End => ({
  kind: "refused",
  ...nameTaken(reference),
});
