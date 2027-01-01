import type { Change, Episode, Look, SandboxCode } from "./change.ts";
import { closed } from "./delivery.ts";
import {
  atRisk,
  glanceAt,
  isNothing,
  leftIn,
  lookIn,
  nothing,
  openEpisodeIn,
  settled,
  unsavedOf,
  withEpisode,
} from "./episode.ts";
import type { Fact } from "./fact.ts";
import { leftAs, outcomeOf, takenWith, withLeft, withLoss } from "./preservation.ts";

type Prepared = Extract<SandboxCode, { readonly kind: "prepared" }>;

/** Where an agent may have worked, and what it left has no outcome yet. */
export const heldIn = (change: Change): readonly Prepared[] =>
  change.sandboxes.filter(
    (code): code is Prepared => code.kind === "prepared" && !leftIn(change, code.sandbox),
  );

/** No agent works there any more. */
export const isRunOver = ({ sandboxes, overRuns }: Change, sandbox: string): boolean =>
  sandboxes.some(
    (code) => code.sandbox === sandbox && code.kind === "prepared" && overRuns.includes(code.run),
  );

/** Something is at risk there, and nobody saw what. */
const unseen = (sandbox: string): Look =>
  glanceAt(sandbox, { head: null, branch: null, onlyThere: { commits: [], isCut: false } });

/** From what is recorded, because nobody looks for more here. */
const recordedIn = (look: Look) => unsavedOf(look, { tips: [], commits: [] }, look.isLast);

/** Resources proved that the sandbox ended. */
export function vanished(
  change: Change,
  { sandbox, run, isAccepted }: Prepared,
  at: string,
): Change {
  const seen = lookIn(change, sandbox);
  const look = seen ?? (openEpisodeIn(change, sandbox) ? unseen(sandbox) : undefined);
  const lost = takenWith(look ? recordedIn(look) : nothing, !isAccepted);
  // Whoever is asked later still finds what was at risk.
  const looks = look && !seen ? [...change.looks, look] : change.looks;
  const noted = settled({ ...change, looks }, sandbox);
  const next = isNothing(lost)
    ? noted
    : withLoss(noted, { sandbox, at, isDiscarded: false, ...lost });
  // After the end of the run, nobody asks any more.
  const isFinal = change.overRuns.includes(run);
  return withLeft(next, { sandbox, outcome: outcomeOf(next, lost), isFinal });
}

/** The team gave up what was at risk. Resources already lets go of the sandbox. */
export function discarded(
  change: Change,
  { sandbox, atRisk: commits, isDataMissing, hasStash, nested }: Episode,
  { act, at }: { readonly act: string; readonly at: string },
): Change {
  const loss = { sandbox, at, isDiscarded: true, commits, isDataMissing, hasStash, nested };
  const over = settled(withEpisode(change, sandbox, { discardedBy: act }), sandbox);
  return leftAs(withLoss(over, loss), { sandbox, outcome: "loss-recorded", isFinal: true });
}

/** `hasPublication`: the run asked for one, and it may have prepared nothing. `retained`: Execution could not save the work, and knows of no episode. */
export function runOver(
  change: Change,
  run: string,
  hasPublication: boolean,
  retained: { readonly id: string; readonly at: string; readonly cause: Fact } | null,
): Change {
  const isKnown = hasPublication || change.occurrences.some((each) => each.run === run);
  if (change.overRuns.includes(run) || !isKnown) return change;
  const over = closed(change, (each) => each.run === run);
  const held = heldIn(over).filter((code) => code.run === run);
  const quiet = held.reduce<Change>(
    (current, { sandbox }) => withEpisode(current, sandbox, { isActive: false }),
    { ...over, overRuns: [...over.overRuns, run] },
  );
  const last = held.at(-1);
  if (retained === null || last === undefined || openEpisodeIn(quiet, last.sandbox)) return quiet;
  const { sandbox } = last;
  const unsaved = recordedIn(lookIn(quiet, sandbox) ?? unseen(sandbox));
  return atRisk(quiet, sandbox, { ...retained, unsaved, isActive: false });
}
