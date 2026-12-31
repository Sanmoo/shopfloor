import type {
  Change,
  Delivery,
  Loss,
  OccurrenceId,
  Occurrence,
  Point,
  SandboxCode,
} from "./change.ts";
import { type Fact, type Listed, listed, quoted, shortOf } from "./fact.ts";

/** A change whose code goes to a sandbox. */
export type StartedChange = Change & { readonly startCommit: string };

const commitsIn = (commits: readonly string[]) => listed([...new Set(commits)].map(shortOf));

/** Where the sandbox has a commit that is outside the branch. */
export const looseRef = (commit: string) => `refs/factory/loose/${commit}`;

export const isOf =
  ({ run, position }: OccurrenceId) =>
  (other: OccurrenceId) =>
    other.run === run && other.position === position;

export const currentVersion = ({ versions }: Change): string | null => versions.at(-1)?.tip ?? null;
export const entryOf = (change: StartedChange) => currentVersion(change) ?? change.startCommit;

export const isOpenAs = (id: OccurrenceId) => (other: Occurrence) =>
  other.isOpen && isOf(id)(other);

/** The last good point, if the occurrence went beyond where it began. */
export function progressOf({ points, entry }: Occurrence): Point | undefined {
  const good = points.findLast(({ refusal }) => refusal === null);
  return good?.commit === entry ? undefined : good;
}

function refusedFact(points: readonly Point[], commit: string): Fact[] {
  const refused = points.filter(({ refusal }) => refusal !== null);
  if (refused.length === 0) return [];
  const sentences = [
    `These commits were refused, and they are not here: ${commitsIn(refused.map((point) => point.commit))}.`,
    `The code is at commit ${shortOf(commit)}.`,
  ];
  const isFor = (reason: Point["refusal"]) => refused.some(({ refusal }) => refusal === reason);
  if (isFor("content-changed")) sentences.push("This task may only read the code.");
  if (isFor("unrelated-history"))
    sentences.push("Their history does not start from the code you received.");
  return [{ code: "commits-refused", text: sentences.join(" ") }];
}

/** All that the lists have, each name once. */
function together(lists: readonly Listed[]): Listed {
  const names = [...new Set(lists.flatMap((list) => list.names))];
  const others = lists.reduce((sum, list) => sum + list.total - list.names.length, 0);
  return { names, total: names.length + others };
}

function lossFacts(losses: readonly Loss[]): Fact[] {
  const facts: Fact[] = [];
  const nested = together(losses.map((loss) => loss.nested));
  const commits = losses.flatMap((loss) => loss.commits.map(({ commit }) => commit));
  if (losses.some(({ hasStash }) => hasStash))
    facts.push({ code: "stash-lost", text: "Your stash was not saved." });
  if (nested.total > 0)
    facts.push({
      code: "nested-repository",
      text: `The Git repository in ${listed(nested.names.map(quoted), nested.total)}, inside the code, was not saved.`,
    });
  if (commits.length > 0)
    facts.push({ code: "commits-lost", text: `These commits were lost: ${commitsIn(commits)}.` });
  if (losses.some(({ isDataMissing }) => isDataMissing))
    facts.push({
      code: "data-missing",
      text: "Some of your earlier work was lost, and it is not known what.",
    });
  return facts;
}

function restoredFacts({ commit, isEmergency }: Point): Fact[] {
  const at = shortOf(commit);
  const restored = {
    code: "restored",
    text: `Your earlier work on this task is back, at commit ${at}.`,
  };
  const emergency = {
    code: "emergency-content",
    text: `The factory made the commit ${at} with work you had not committed. Redo its content in commits of your own before you finish.`,
  };
  return isEmergency ? [restored, emergency] : [restored];
}

const looseFacts = (loose: readonly string[]): Fact[] =>
  loose.length === 0
    ? []
    : [
        {
          code: "loose-work",
          text: `There is earlier work outside your branch, in ${listed(loose.map(looseRef))}. Use it if it helps.`,
        },
      ];

/** `isThere`: the sandbox already has code, and nobody touches it. `isOfAnother`: the one that another occurrence left there. */
export function deliveryTo(
  change: StartedChange,
  { sandbox, ...occurrence }: OccurrenceId & { readonly sandbox: string },
): Delivery & { readonly isThere: boolean; readonly isOfAnother: boolean } {
  const known = change.occurrences.find(isOpenAs(occurrence));
  const progress = known && progressOf(known);
  const { commit } = progress ?? { commit: entryOf(change) };
  const there = change.sandboxes.find((each) => each.sandbox === sandbox);
  if (there?.kind === "prepared") {
    if (isOf(occurrence)(there)) {
      return { commit: there.commit, recovery: there.recovery, isThere: true, isOfAnother: false };
    }
    // Another occurrence went before it. What was told to that one is not of this one.
    return { commit, recovery: [], isThere: true, isOfAnother: true };
  }
  const recovery = [
    ...(progress ? restoredFacts(progress) : []),
    ...(known ? [...lossFacts(known.losses), ...refusedFact(known.points, commit)] : []),
    ...looseFacts(change.loose),
  ];
  return { commit, recovery, isThere: false, isOfAnother: false };
}

const withSandbox = (change: Change, code: SandboxCode): readonly SandboxCode[] => [
  ...change.sandboxes.filter(({ sandbox }) => sandbox !== code.sandbox),
  code,
];

export const isAcceptedIn = ({ sandboxes }: Change, sandbox: string): boolean =>
  sandboxes.some((each) => each.sandbox === sandbox && each.kind === "prepared" && each.isAccepted);
/** Whether the last delivery that was checked there was accepted. */
export const withAcceptance = (change: Change, sandbox: string, isAccepted: boolean): Change => ({
  ...change,
  sandboxes: change.sandboxes.map((each) =>
    each.sandbox === sandbox && each.kind === "prepared" ? { ...each, isAccepted } : each,
  ),
});

/** The command that may still be putting code in the sandbox. */
export function commandIn({ sandboxes }: Change, sandbox: string): string | null {
  const code = sandboxes.find((each) => each.sandbox === sandbox);
  return code?.kind === "filling" ? code.command : null;
}

/** Recorded before the command leaves. From the first one on, the unit starts at this commit. */
export function filling(
  change: Change,
  startCommit: string,
  { sandbox, command }: { readonly sandbox: string; readonly command: string },
): Change {
  const known = change.startCommit ?? startCommit;
  if (known !== startCommit)
    throw new Error(`the unit already starts at ${known}, and not at ${startCommit}`);
  const sandboxes = withSandbox(change, { kind: "filling", sandbox, command });
  return { ...change, startCommit, sandboxes };
}

/** What these occurrences did, and is in no version, stays aside. */
export function closed<Any extends Change>(
  change: Any,
  isIncluded: (occurrence: Occurrence) => boolean,
): Any {
  const isOver = (each: Occurrence) => each.isOpen && isIncluded(each);
  const left = change.occurrences
    .filter(isOver)
    .flatMap((each) => progressOf(each)?.commit ?? [])
    .filter((commit) => !change.versions.some(({ tip }) => tip === commit));
  return {
    ...change,
    loose: [...new Set([...change.loose, ...left])],
    occurrences: change.occurrences.map((each) =>
      isOver(each) ? { ...each, isOpen: false } : each,
    ),
  };
}

/** The other occurrences are over when this one begins. */
export const begun = (change: StartedChange, occurrence: OccurrenceId): StartedChange =>
  closed(change, (each) => !isOf(occurrence)(each));

/** The agent may work there from now on. */
export function prepared(
  current: StartedChange,
  to: OccurrenceId & { readonly sandbox: string; readonly mayModify: boolean },
  { commit, recovery }: Delivery,
): Change {
  const { run, position, sandbox, mayModify } = to;
  const change = begun(current, to);
  const occurrence = {
    run,
    position,
    isOpen: true,
    mayModify,
    entry: entryOf(change),
    points: [],
    losses: [],
  };
  return {
    ...change,
    occurrences: change.occurrences.some(isOpenAs(to))
      ? change.occurrences
      : [...change.occurrences, occurrence],
    sandboxes: withSandbox(change, {
      kind: "prepared",
      isAccepted: false,
      sandbox,
      run,
      position,
      commit,
      recovery,
    }),
  };
}
