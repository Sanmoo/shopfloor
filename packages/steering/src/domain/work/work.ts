import type { Fact } from "../ticket/observation.ts";

/** What the current run may still do. */
export type Level = "free" | "suspended" | "interrupted" | "ended";

/** Why the Work does not go on for now. To lift one does not lift another. */
export type Restriction = {
  readonly code: "interrupted" | "authorization-inconclusive" | "checking-integration";
  readonly since: string;
};

/** The run that was asked for, and is not final yet. */
export type CurrentRun = {
  readonly run: string;
  readonly level: Level;
  /** How many times the level changed. Every run begins at 0, and `free`. */
  readonly version: number;
  /** The last version that Execution confirmed. Until it is `version`, the level is owed. */
  readonly confirmed: number;
};

/** By the unit. What the entry fixed stays in the ticket, which keeps the unit open until the Work ends. */
export type Work = {
  /** The identity of the ticket. */
  readonly ticket: string;
  /** 1, of `w1`. */
  readonly cycle: number;
  /** `ending`: the outcome is decided, and something still has to be proved before the end. */
  readonly status: "active" | "ending" | "ended";
  /** While it is active. The oldest first. */
  readonly restrictions: readonly Restriction[];
  readonly currentRun: CurrentRun | null;
  /** What is known of the merge of its own pull request. `elsewhere`: not where the binding says. */
  readonly integration: "undetermined" | "elsewhere" | null;
  /** null: it is active. */
  readonly outcome: { readonly kind: "canceled"; readonly cause: Fact } | null;
};

/** What the ticket says of the Work now. */
export type Standing = {
  /** Why it no longer authorizes the Work. */
  readonly withdrawal: Fact | null;
  /** The pull request of another cycle was merged. */
  readonly isDeliveredElsewhere: boolean;
  /** false: the last reading did not conclude. */
  readonly isKnown: boolean;
};

/** The entry opened a unit in the ticket. */
export const born = (ticket: string, cycle: number): Work => ({
  ticket,
  cycle,
  status: "active",
  restrictions: [],
  currentRun: null,
  integration: null,
  outcome: null,
});

export const isRestricted = ({ restrictions }: Work, code: Restriction["code"]): boolean =>
  restrictions.some((restriction) => restriction.code === code);

export const owesLevel = ({ currentRun }: Work): boolean =>
  currentRun !== null && currentRun.confirmed < currentRun.version;

function levelOf(work: Work): Level {
  if (work.status !== "active" || work.integration === "elsewhere") return "ended";
  if (isRestricted(work, "interrupted")) return "interrupted";
  return work.restrictions.length > 0 ? "suspended" : "free";
}

/** Whatever changes what the level comes from ends here: nobody sees one without the other. */
function levelled(work: Work): Work {
  const { currentRun: run } = work;
  const level = levelOf(work);
  if (run === null || run.level === level) return work;
  // A version that was not confirmed is never sent any more: only the last one counts.
  return { ...work, currentRun: { ...run, level, version: run.version + 1 } };
}

/** `since`: null when the restriction does not hold any more. */
function restricted(work: Work, code: Restriction["code"], since: string | null): Work {
  if (isRestricted(work, code) === (since !== null)) return work;
  const others = work.restrictions.filter((restriction) => restriction.code !== code);
  return { ...work, restrictions: since === null ? others : [...others, { code, since }] };
}

/** Without a delivery. It only ends when nothing acts for it any more. The first cause stays. */
export const canceled = (work: Work, cause: Fact): Work =>
  work.status === "active"
    ? levelled({
        ...work,
        status: "ending",
        restrictions: [],
        outcome: { kind: "canceled", cause },
      })
    : work;

/** Somebody told it to stop. */
export const interrupted = (work: Work, now: string): Work =>
  work.status === "active" ? levelled(restricted(work, "interrupted", now)) : work;

/** Somebody told it to go on. Whatever else holds it still does. */
export const resumed = (work: Work): Work => levelled(restricted(work, "interrupted", null));

/** Its own pull request was merged, and not where the binding says, or nobody knows where yet. */
export function mergeSeen(
  work: Work,
  integration: NonNullable<Work["integration"]>,
  now: string,
): Work {
  // It was merged once: what was proved of it does not change.
  if (work.integration === "elsewhere") return work;
  const next = { ...work, integration };
  return work.status === "active" && integration === "undetermined"
    ? levelled(restricted(next, "checking-integration", now))
    : levelled(next);
}

/** What follows from what the ticket says. `work` itself when nothing changes. */
export function controlled(work: Work, standing: Standing, now: string): Work {
  if (work.status !== "active") return work;
  const { withdrawal, isDeliveredElsewhere, isKnown } = standing;
  // A merge closes the ticket: before anybody calls it canceled, the pull request has to be read.
  const mayBeDelivered = isDeliveredElsewhere || withdrawal?.code === "ticket-closed";
  if (withdrawal !== null && !mayBeDelivered) return canceled(work, withdrawal);
  const isChecking = mayBeDelivered || work.integration === "undetermined";
  const read = restricted(work, "authorization-inconclusive", isKnown ? null : now);
  return levelled(restricted(read, "checking-integration", isChecking ? now : null));
}

/** From here on, `run` may have begun, also without an answer. */
export function runAsked(work: Work, run: string): Work {
  if (work.status !== "active" || work.currentRun !== null)
    throw new Error(`the run ${run} cannot be the current one`);
  return levelled({ ...work, currentRun: { run, level: "free", version: 0, confirmed: 0 } });
}

/** Nothing of `run` acts any more. The end of an older one, told again, does not reach the current one. */
export const runOver = (work: Work, run: string): Work =>
  work.currentRun?.run === run ? { ...work, currentRun: null } : work;

/** The last step of a Work whose outcome is decided. */
export function ended(work: Work): Work {
  if (work.status !== "ending" || work.currentRun !== null)
    throw new Error("the Work cannot end yet");
  return { ...work, status: "ended" };
}
