import { type Notice, slotFor } from "./due.ts";
import { mergeSeen } from "./outcome.ts";
import type { Risk, Seen } from "./run.ts";
import { shownAs } from "./status.ts";
import { type PullRequest, seeking, withPullRequest, type Work } from "./work.ts";

/** What Execution says of a run. Only what is read here. */
export type RunReading = {
  readonly spent: Seen["spent"];
  readonly occurrences: readonly {
    readonly state: "due" | "in-progress" | "waiting" | "stopped" | "done" | "superseded";
    readonly delay: {
      readonly reason: { readonly code: string };
      readonly until: string | null;
    } | null;
  }[];
  readonly stops: readonly object[];
  readonly native: readonly { readonly answer: string }[];
};

/** What the other modules say, all of it read with nothing happening to the Work in the meantime. */
export type Findings = {
  /** null: Engineering does not have the unit yet. */
  readonly change: {
    /** `tip`: the last commit. */
    readonly versions: readonly { readonly number: number; readonly tip: string }[];
    readonly publishedVersion: number | null;
    readonly pullRequest: PullRequest | null;
  } | null;
  readonly integration:
    | "no-pull-request"
    | "open"
    | "closed"
    | "undetermined"
    | "inconclusive"
    | "integrated"
    | "integrated-elsewhere"
    | null;
  /** Of the last one that was asked for. null: it did not begin yet, or there is nothing to know of it. */
  readonly run: RunReading | null;
  /** What of the Work was not saved, for each time that it could not be. */
  readonly risks: readonly (Risk & { readonly episode: string })[];
  /** A pull request that was merged, and nobody knows where. Of another Work of the ticket too, when this one waits to know it. */
  readonly undetermined: { readonly pullRequest: number; readonly since: string } | null;
};

/** The answer that proves that its pull request is there. */
const isPublication = ({ answer }: RunReading["native"][number]): boolean => answer === "done";

function doingOf({ occurrences, stops }: RunReading): Pick<Seen, "doing" | "until"> {
  const until = null;
  if (occurrences.some(({ state }) => state === "in-progress"))
    return { doing: "in-progress", until };
  // One that something stopped too does not go on when the quota comes back.
  const quota = occurrences.find(
    ({ state, delay }) => state === "waiting" && delay?.reason.code === "model-quota",
  );
  if (quota) return { doing: "waits-quota", until: quota.delay!.until };
  const left = occurrences.filter(({ state }) => state === "due" || state === "waiting");
  if (left.length === 0) return { doing: stops.length > 0 ? "stopped" : "goes-on", until };
  const isPublishing = left.every(({ delay }) => delay?.reason.code === "publication-uncertain");
  return { doing: isPublishing ? "waits-checks" : "goes-on", until };
}

function withRunRead(work: Work, run: RunReading | null): Work {
  if (run === null) return work;
  const { currentRun } = work;
  return {
    ...work,
    isAttended: work.isAttended || run.native.some(isPublication),
    currentRun: currentRun && { ...currentRun, seen: { spent: run.spent, ...doingOf(run) } },
  };
}

/** The version that counts is in the pull request. */
function isPublished(change: Findings["change"]): boolean {
  const last = change?.versions.at(-1);
  return (
    last !== undefined && change!.pullRequest !== null && last.number === change!.publishedVersion
  );
}

/** Nothing goes on, and nothing is to begin. */
const isIdle = ({ status, currentRun, integration, isAttended }: Work): boolean =>
  status === "active" && currentRun === null && integration === null && isAttended;

export const asksForPerson = ({ runs }: Work): boolean =>
  runs.at(-1)?.ending?.end?.outcome === "needsIntervention";

/**
 * Whether it would wait for a review that nobody can do, or that is not what it needs. A restriction does not begin this, and does not end it either:
 * who was told would be told again each time that GitHub does not answer.
 */
function silentSince(work: Work, change: Findings["change"], now: string): string | null {
  if (!isIdle(work) || (isPublished(change) && !asksForPerson(work))) return null;
  return work.silentSince ?? (work.restrictions.length === 0 ? now : null);
}

const merged: ReadonlySet<Findings["integration"]> = new Set([
  "undetermined",
  "integrated",
  "integrated-elsewhere",
]);

/** What the Work needs now. The same facts give the same answer, whenever they are read. */
export function evaluated(
  work: Work,
  { change, integration, run }: Findings,
  { notices, now }: { readonly notices: readonly Notice[]; readonly now: string },
): Work {
  const read = withRunRead(work, run);
  // Engineering tells by itself where it went, until it is recorded. Before that, nothing else may begin.
  const next = merged.has(integration) ? mergeSeen(read, "undetermined", now) : read;
  const known = {
    ...withPullRequest(next, change?.pullRequest ?? null),
    isPullRequestClosed: integration === "closed",
    unreadSince: null,
    silentSince: silentSince(next, change, now),
  };
  // It may have been merged, and nobody knows.
  const seeks = integration === "inconclusive" ? null : slotFor(next, notices);
  return shownAs(seeking(known, seeks), notices, now);
}

/** Somebody has a damaged record of it: nothing is decided, and nothing begins with what was decided before. */
export const unread = (work: Work, now: string): Work =>
  seeking({ ...work, unreadSince: work.unreadSince ?? now }, null);
