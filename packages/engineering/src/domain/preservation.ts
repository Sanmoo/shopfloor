import {
  type Change,
  isWorkKept,
  type Left,
  type Loss,
  type Occurrence,
  type Outcome,
  type Unsaved,
} from "./change.ts";
import { isOf, type StartedChange } from "./delivery.ts";
import { isNothing, leftIn, withDebt } from "./episode.ts";
import {
  emergencyTrailer,
  looseWith,
  pointsWith,
  type Received,
  withRefused,
} from "./inspection.ts";

/** What a commit of the Factory says. The last line, or the author, tells it apart. */
export const emergencyMessage = (
  position: string,
) => `wip: trabalho não commitado, salvo pela Factory

Este conteúdo pode estar incompleto. Reorganize-o em commits seus antes de concluir.

${emergencyTrailer} ${position}`;

/** The commit that the sandbox got, and the last occurrence that got it there. undefined: no agent ever had code in it. */
export function workIn(
  { sandboxes, occurrences }: Change,
  sandbox: string,
): { readonly given: string; readonly occurrence: Occurrence } | undefined {
  const code = sandboxes.find((each) => each.sandbox === sandbox);
  if (code?.kind !== "prepared") return undefined;
  return { given: code.commit, occurrence: occurrences.findLast(isOf(code))! };
}

const withOccurrence = <Any extends Change>(
  change: Any,
  before: Occurrence,
  after: Partial<Occurrence>,
): Any => ({
  ...change,
  occurrences: change.occurrences.map((each) => (each === before ? { ...each, ...after } : each)),
});

/** The commits that came are what the occurrence did or, when its agent did not work since the last accepted delivery, stay aside. `made`: the tips with something new. */
export function savedWork(
  change: StartedChange,
  occurrence: Occurrence,
  received: Received,
  made: readonly string[],
  hasWorked: boolean,
): StartedChange {
  if (hasWorked && occurrence.isOpen) {
    const points = pointsWith(occurrence, received);
    return withOccurrence({ ...change, loose: looseWith(change, received) }, occurrence, {
      points,
    });
  }
  const { commit, isRelated, aside, emergencies } = received;
  const tips = [{ commit, isRelated }, ...(aside ? [aside] : [])];
  const news = tips.filter((tip) => made.includes(tip.commit));
  const strange = news.filter((tip) => !tip.isRelated).map((tip) => tip.commit);
  const good = news.filter((tip) => tip.isRelated).map((tip) => tip.commit);
  const points = withRefused(occurrence.points, strange, "unrelated-history", emergencies);
  const loose = [...new Set([...change.loose, ...good])];
  return withOccurrence({ ...change, loose }, occurrence, { points });
}

/** Of an activity that could only read. `emergency`: the one of them that the Factory made. */
export const refusedWork = (
  change: StartedChange,
  occurrence: Occurrence,
  made: readonly string[],
  emergency: string | null,
): StartedChange =>
  withOccurrence(change, occurrence, {
    points: withRefused(
      occurrence.points,
      made,
      "content-changed",
      emergency === null ? [] : [emergency],
    ),
  });

/** Once for each sandbox: asked again, it did not lose more. */
export function withLoss(change: Change, loss: Loss): Change {
  const { occurrence } = workIn(change, loss.sandbox)!;
  if (occurrence.losses.some(({ sandbox }) => sandbox === loss.sandbox)) return change;
  return withOccurrence(change, occurrence, { losses: [...occurrence.losses, loss] });
}

/** Whether it takes more than a stash or a repository inside the code, which nobody ever saves. */
export const isLost = ({ commits, isDataMissing }: Unsaved): boolean =>
  commits.length > 0 || isDataMissing;

export const outcomeOf = (change: Change, lost: Unsaved): Outcome => {
  if (isLost(lost)) return "loss-recorded";
  if (isWorkKept(change)) return "preserved";
  return isNothing(lost) ? "nothing-to-preserve" : "loss-recorded";
};

/** Nothing else runs there. What was seen there stays: some of it may be here already, without a record. */
export const leftAs = <Any extends Change>(change: Any, left: Left): Any => ({
  ...change,
  left: [...change.left.filter(({ sandbox }) => sandbox !== left.sandbox), left],
});
/** The same, and Resources has to be told, once. */
export function withLeft(change: Change, left: Left): Change {
  const next = leftAs(change, left);
  return leftIn(change, left.sandbox) === undefined
    ? withDebt(next, { sandbox: left.sandbox, act: "release" })
    : next;
}

/** It was given up, or it ended, while somebody looked at it, and that one saw all that there was. */
export const withLossSeen = <Any extends Change>(
  change: Any,
  sandbox: string,
  unsaved: Unsaved,
): Any => ({
  ...change,
  occurrences: change.occurrences.map((each) => ({
    ...each,
    losses: each.losses.map((loss) => (loss.sandbox === sandbox ? { ...loss, ...unsaved } : loss)),
  })),
});
/** For who knows better what was lost. */
export const withoutLoss = <Any extends Change>(change: Any, sandbox: string): Any => ({
  ...change,
  occurrences: change.occurrences.map((each) => ({
    ...each,
    losses: each.losses.filter((loss) => loss.sandbox !== sandbox),
  })),
});
/** Of a sandbox that ended. Nobody can tell any more that an agent left nothing else there, since the last accepted delivery. */
export const takenWith = (unsaved: Unsaved, hasWorked: boolean): Unsaved =>
  hasWorked && !isLost(unsaved) ? { ...unsaved, isDataMissing: true } : unsaved;
