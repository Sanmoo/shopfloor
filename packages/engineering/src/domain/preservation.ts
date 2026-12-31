import { type Change, isWorkKept, type Loss, type Occurrence, type Outcome } from "./change.ts";
import { isOf, type StartedChange } from "./delivery.ts";
import {
  type CheckoutState,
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

/** Whether the folder has files that are in no commit. */
export const hasUncommitted = ({ uncommitted, untracked }: CheckoutState): boolean =>
  uncommitted.total + untracked.total > 0;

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
): Change {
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
  change: Change,
  occurrence: Occurrence,
  made: readonly string[],
  emergency: string | null,
): Change =>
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

/** Of a sandbox that nobody lost. */
export const outcomeOf = (change: Change, hasLoss: boolean): Outcome => {
  if (isWorkKept(change)) return "preserved";
  return hasLoss ? "loss-recorded" : "nothing-to-preserve";
};

/** Nothing else runs there, and Resources has to be told. */
export const withLeft = (change: Change, sandbox: string, outcome: Outcome): Change => ({
  ...change,
  left: [...change.left, { sandbox, outcome, isReleased: false }],
});
export const released = (change: Change, sandbox: string): Change => ({
  ...change,
  left: change.left.map((each) =>
    each.sandbox === sandbox ? { ...each, isReleased: true } : each,
  ),
});
export const leftIn = ({ left }: Change, sandbox: string) =>
  left.find((each) => each.sandbox === sandbox);
/** Whether another module still has to be told something. */
export const isOwing = ({ left }: Change): boolean => left.some(({ isReleased }) => !isReleased);
