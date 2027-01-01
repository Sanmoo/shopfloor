import type { OfStop } from "../texts/notice.ts";
import type { About } from "../ticket/notice.ts";
import { secondsAfter } from "../trouble.ts";
import { hasBalance, isLimitReached, isRunDue, totalSpent } from "./due.ts";
import { asksForPerson, type Findings } from "./evaluation.ts";
import type { Stop, StopCause, StopCode } from "./run.ts";
import { isMerged, knownRun, type Work } from "./work.ts";

/** The ones of a stop that have a text of their own. */
type FromStop = OfStop | "records-unreadable" | "progress-at-risk";

/** What holds a publication for now, or ends with the run: nobody has to do anything. */
const withoutNotice: ReadonlySet<string> = new Set([
  "not-authorized",
  "authorization-inconclusive",
  "operating-condition",
  "superseded",
  "unit-ended",
]);
const ofPublication = ({ fact }: StopCause) =>
  withoutNotice.has(fact.code) ? null : "publish-blocked";

const ofPreparation = new Map<string, FromStop | null>([
  ["definition-unreadable", "records-unreadable"],
  ["declaration-missing", "environment-failed"],
  ["declaration-invalid", "environment-failed"],
  ["image-refused", "environment-failed"],
  ["unit-ended", null],
]);

/** Which notice comes of each cause of a stop. null: none. */
const fromCause: Record<StopCode, (cause: StopCause) => FromStop | null> = {
  "attempts-exhausted": () => "attempts-exhausted",
  failed: () => "activity-failed",
  "output-invalid": () => "activity-failed",
  "preparation-blocked": ({ fact: { code } }) =>
    ofPreparation.has(code) ? ofPreparation.get(code)! : "checkout-blocked",
  "process-unreadable": () => "records-unreadable",
  "queue-exhausted": () => "profiles-exhausted",
  "access-blocked": () => "access-blocked",
  "time-exhausted": () => "activity-limit",
  "cost-exhausted": () => "activity-limit",
  // It is the limit of the whole Work that is over.
  "reserve-exhausted": () => null,
  "not-preserved": () => "progress-at-risk",
  "native-held": ofPublication,
  "native-refused": ofPublication,
  "native-unresolved": () => "publish-uncertain",
  "internal-failure": () => "internal-failure",
  "condition-without-value": () => "process-stuck",
};

/** What a stop tells the team. With several causes, the queue of models goes first, and then the first one that tells something. */
function ofStop(
  { stop, step, causes }: Stop,
  run: string,
  work: Work,
  found: Findings,
): readonly About[] {
  const told = causes.flatMap((cause) => {
    const code = fromCause[cause.code](cause);
    return code ? { code, cause } : [];
  });
  const first = told.find(({ code }) => code === "profiles-exhausted") ?? told[0];
  if (first === undefined) return [];
  const { code, cause } = first;
  const { risks, change } = found;
  const subject = { key: `stop ${stop}`, stop, run };

  if (code === "progress-at-risk") return [ofRisk(cause, subject, found)];
  // What could not be saved before keeps the next sandbox from being prepared.
  if (cause.code === "preparation-blocked" && risks[0]) return [atRisk(risks[0], stop)];
  if (code === "records-unreadable") return [{ ...subject, facts: { code, of: "definition" } }];
  const tip = change?.versions.at(-1)?.tip ?? null;
  const facts = { code, step, cause, causes: causes.map((each) => each.code) };
  return [{ ...subject, facts: { ...facts, branch: work.branch, tip } }];
}

/** What a run could not save, and holds it. */
function ofRisk({ details }: StopCause, subject: Omit<About, "facts">, { risks }: Findings): About {
  const { episode, ...risk } = (details as Extract<StopCause["details"], { readonly kind: "risk" }>)
    .risk;
  // Without an answer of Engineering there is none here, and there may be one there.
  const open = episode === null ? risks[0] : risks.find((each) => each.episode === episode);
  const known = open?.episode ?? episode;
  return known === null
    ? { ...subject, facts: { code: "progress-at-risk", episode, risk } }
    : atRisk({ ...risk, ...open, episode: known }, subject.stop);
}

/** It may be lost also after the run is over. */
const atRisk = ({ episode, ...risk }: Findings["risks"][number], stop: string | null): About => ({
  key: `episode ${episode}`,
  stop,
  run: null,
  facts: { code: "progress-at-risk", episode, risk },
});

const ofWork = { stop: null, run: null };

/** Whoever raises the limit does not resume what stopped because of the last one: until they do, the ticket goes on saying which one it was. */
function ofLimit(work: Work, before: readonly About[]): readonly About[] {
  const key = "limit";
  const isReached = isLimitReached(work);
  if (hasBalance(work) && (isReached || isRunDue(work))) {
    const told = before.filter((about) => about.key === key);
    if (told.length > 0) return told;
  }
  if (!isReached) return [];
  const facts = { code: "work-limit", spent: totalSpent(work), limits: work.limits } as const;
  return [{ ...ofWork, key, facts }];
}

function ofSilence(work: Work, { change }: Findings): readonly About[] {
  if (work.silentSince === null) return [];
  const why = asksForPerson(work) ? "asked" : "unpublished";
  const show = work.runs.at(-1)?.ending?.end?.show ?? [];
  const isChanged = (change?.versions ?? []).length > 0;
  const facts = { code: "needs-intervention", why: isChanged ? why : "unchanged", show } as const;
  return [{ ...ofWork, key: "silence", facts }];
}

/** For so long, a merge may still be found out without anybody. */
const mostSecondsUnknown = 30 * 60;
function ofMerge(work: Work, { undetermined }: Findings, now: string): readonly About[] {
  const { integration, closing, failed } = work;
  const about = { ...ofWork, key: "merge" };
  const isLate = (since: string) => secondsAfter(since, mostSecondsUnknown) <= now;
  if (isMerged(work)) {
    const { pullRequest, branch } = integration as Exclude<typeof integration, string | null>;
    return [{ ...about, facts: { code: "integrated-elsewhere", pullRequest, branch: branch! } }];
  }
  if (integration === null && closing === null) return [];
  if (undetermined) {
    const { pullRequest, since } = undetermined;
    const facts = { code: "integration-undetermined", pullRequest } as const;
    return isLate(since) ? [{ ...about, facts }] : [];
  }
  const isUnread = closing !== null && failed?.step === "integration" && isLate(failed.since);
  return isUnread ? [{ ...about, facts: { code: "integration-unread" } }] : [];
}

/** All that an active Work has to tell the team now. `before`: what the ticket already says of it. */
export function noticesOf(
  work: Work,
  found: Findings,
  before: readonly About[],
  now: string,
): readonly About[] {
  const { currentRun } = work;
  const stops = currentRun ? knownRun(work, currentRun.run).stops : [];
  const all: readonly About[] = [
    ...stops.flatMap(({ stop }) => ofStop(stop, currentRun!.run, work, found)),
    // While a run goes on, it is its stop that says it.
    ...(currentRun ? [] : found.risks.map((risk) => atRisk(risk, null))),
    ...(work.requestLostSince
      ? [
          {
            ...ofWork,
            key: "request",
            facts: { code: "records-unreadable", of: "request" } as const,
          },
        ]
      : []),
    ...ofLimit(work, before),
    ...ofSilence(work, found),
    ...ofMerge(work, found, now),
  ];
  return all.filter(({ key }, index) => all.findIndex((other) => other.key === key) === index);
}
