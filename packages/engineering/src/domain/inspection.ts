import type { Change, Commit, OccurrenceId, Occurrence, Point } from "./change.ts";
import { currentVersion, isOf, isOpenAs, progressOf, type StartedChange } from "./delivery.ts";
import {
  contentChanged,
  type Fact,
  type Listed,
  listed,
  quoted,
  shortOf,
  unrelatedHistory,
} from "./fact.ts";

/** Where the agent is. */
export type Tips = {
  /** null: it is not at a commit. */
  readonly head: string | null;
  /** The tip of the branch of the Work. null: the branch is gone. */
  readonly branch: string | null;
};
/** The commits that the Installation does not have, from the newest to the oldest. `isCut`: there are more, or nobody could list them. */
export type OnlyThere = { readonly commits: readonly Commit[]; readonly isCut: boolean };
export type TipsRead = Tips & { readonly onlyThere: OnlyThere };
/** What is in the checkout after the agent stopped. */
export type CheckoutState = TipsRead & {
  readonly isOnBranch: boolean;
  readonly hasStash: boolean;
  /** A rebase, a merge or a cherry-pick. */
  readonly isOperationPending: boolean;
  /** Changed or deleted, in the index or out of it. */
  readonly uncommitted: Listed;
  /** New, and no `.gitignore` covers them. */
  readonly untracked: Listed;
  /** The folders with a Git repository of their own, whose content may be only in the sandbox. */
  readonly nested: Listed;
};

/** Who makes the commits that save what was not committed. Each one has a line that begins with the trailer. */
export const factoryEmail = "factory@users.noreply.invalid";
export const emergencyTrailer = "Factory-Emergency:";

/** Who makes the commits of the agent. The checkout is given with it. If the image or the agent sets another one, nobody looks at their messages. */
export const agentEmail = "factory-builder@users.noreply.invalid";

export type Faults = {
  /** The commits of the Factory, by the author or by the trailer. */
  readonly emergencies: readonly string[];
  /** Over 100 MiB. */
  readonly largeFiles: readonly string[];
};
/** What a commit says that closes an issue. */
export type Closing = { readonly commit: string; readonly text: string };
type Tip = { readonly commit: string; readonly isRelated: boolean };
/** What came from the sandbox, read here. */
export type Received = Tip &
  Faults & {
    /** The commits that are not of the target. */
    readonly own: readonly string[];
    /** Another tip, with commits that the first one does not have. */
    readonly aside: Tip | null;
  };

/** What a delivery is, when its commits came. */
export type Judgement =
  | {
      readonly kind: "acceptable";
      readonly version: string | null;
      readonly change: {
        readonly produced: boolean;
        readonly exists: boolean;
        readonly hasPullRequest: boolean;
      };
    }
  | { readonly kind: "correctable"; readonly reasons: readonly Fact[] }
  | { readonly kind: "integrity-lost"; readonly fact: Fact };

/** What the agent has to correct, and that can be told without its commits. Who may only read is never told to make one. */
export function reasonsIn(
  state: CheckoutState,
  branch: string,
  mayModify: boolean,
): readonly Fact[] {
  const { uncommitted, untracked, nested } = state;
  const filesOf = ({ names, total }: Listed) => listed(names.map(quoted), total);
  const reasons: Fact[] = [];
  const tell = (applies: boolean, code: string, text: string) =>
    applies && reasons.push({ code, text });
  tell(
    state.isOperationPending,
    "operation-in-progress",
    `A rebase, merge or cherry-pick is not finished. ${mayModify ? "Finish or abort it." : "Abort it."}`,
  );
  tell(
    !state.isOnBranch,
    "not-on-branch",
    `HEAD is not on the branch ${quoted(branch)}. Go back to it${mayModify ? ", with your commits there" : ""}.`,
  );
  tell(
    uncommitted.total > 0,
    "uncommitted-changes",
    `These files have changes that are not committed: ${filesOf(uncommitted)}. Commit or undo them. \`git status\` may not show all of them.`,
  );
  tell(
    untracked.total > 0,
    "untracked-files",
    `These new files are not committed, and no .gitignore covers them: ${filesOf(untracked)}. ${mayModify ? "Commit, ignore or delete them." : "Delete them."}`,
  );
  tell(
    nested.total > 0,
    "untracked-files",
    mayModify
      ? `The files in these folders are not in your commits, because each folder has a Git repository of its own: ${filesOf(nested)}. To keep them, delete the \`.git\` of the folder, run \`git rm -r --cached --ignore-unmatch\` on the folder, and commit its files: \`git add\` skips the ones that a .gitignore covers. If you do not need them, delete the folder. If it is a submodule, bring it with \`git submodule update --init\`, and leave it clean, at a commit that its own repository has.`
      : `These folders have a Git repository of their own: ${filesOf(nested)}. Delete them. If one is a submodule, leave it as it was.`,
  );
  tell(
    state.hasStash,
    "stash-pending",
    `There is a stash. ${mayModify ? "Apply and commit it, or drop it." : "Drop it."}`,
  );
  return reasons;
}

/** Whether it is another code. What is only new, and in no commit, is not. `given`: what the sandbox got. */
export const isChanged = (state: CheckoutState, given: string): boolean =>
  state.head !== given || (state.branch ?? given) !== given || state.uncommitted.total > 0;

const reasonsOf = ({ emergencies, largeFiles }: Faults): Fact[] => [
  ...emergencies.map((commit) => ({
    code: "emergency-commit",
    text: `The factory made the commit ${shortOf(commit)} to save work you had not committed. Redo its content in commits of your own.`,
  })),
  ...(largeFiles.length > 0
    ? [
        {
          code: "file-too-large",
          text: `GitHub refuses files over 100 MiB: ${listed(largeFiles.map(quoted))}. Take them out of every commit, also if a later one deletes them.`,
        },
      ]
    : []),
];

/** `tip`: of the delivery. With it, the agent sees that the content is the same. */
export function reasonsInMessages(closings: readonly Closing[], tip: string): readonly Fact[] {
  if (closings.length === 0) return [];
  const told = closings.map(({ commit, text }) => `${shortOf(commit)} says ${quoted(text)}`);
  return [
    {
      code: "closes-issue",
      text: `When your work is merged, GitHub would close an issue or a pull request because of the messages of these commits: ${listed(told)}. Change only these messages, and keep the rest of what each one says: take out the form of \`close\`, \`fix\` or \`resolve\` that comes right before the issue, as in \`For #12\`. Do it also if it is the issue of your task: the pull request closes it. Use \`git commit --amend\` with \`--message\` for the last commit. For an earlier one, use \`git rebase --interactive --rebase-merges\`, with \`GIT_SEQUENCE_EDITOR\` set to a command that adds a line \`break\` after the line of each of these commits, also of a \`merge\`, and amend each one where it stops. Right after that, \`git diff ${shortOf(tip)} HEAD\` must show nothing.`,
    },
  ];
}

/** The commit that the sandbox got for the occurrence. */
export function givenTo(
  { sandboxes }: Change,
  { sandbox, ...occurrence }: OccurrenceId & { readonly sandbox: string },
): string {
  const code = sandboxes.find((each) => each.sandbox === sandbox);
  if (code?.kind !== "prepared" || !isOf(occurrence)(code))
    throw new Error(`the sandbox ${sandbox} has no code for the position ${occurrence.position}`);
  return code.commit;
}

/** Every commit of the unit that is in the Installation, by a reference of its own. */
export const keptBy = (change: StartedChange): readonly string[] => [
  ...new Set([
    change.startCommit,
    ...change.versions.map(({ tip }) => tip),
    ...change.loose,
    ...change.occurrences.flatMap(({ points }) => points.map(({ commit }) => commit)),
  ]),
];

/** Kept, and never handed out. */
export const withRefused = (
  points: readonly Point[],
  commits: readonly string[],
  refusal: Point["refusal"],
  emergencies: readonly string[] = [],
): readonly Point[] => [
  ...points,
  ...commits
    .filter((commit) => !points.some((point) => point.commit === commit))
    .map((commit) => ({ commit, isEmergency: emergencies.includes(commit), refusal })),
];

/** With the commits that came as points, from now on in the Installation. */
export function pointsWith(
  occurrence: Occurrence,
  { commit, isRelated, aside, emergencies }: Received,
): readonly Point[] {
  const { points, entry } = occurrence;
  const tips = [{ commit, isRelated }, ...(aside ? [aside] : [])];
  const strange = tips.filter((tip) => !tip.isRelated).map((tip) => tip.commit);
  const all = withRefused(points, strange, "unrelated-history", emergencies);
  const last = progressOf(occurrence)?.commit ?? entry;
  const isNew = isRelated && commit !== last;
  const good = { commit, isEmergency: emergencies.includes(commit), refusal: null };
  return isNew ? [...all, good] : all;
}

/** What is outside the branch, and is not in what was delivered. */
export function looseWith({ loose }: Change, { aside, own }: Received): readonly string[] {
  const more = aside?.isRelated ? [aside.commit] : [];
  return [...new Set([...loose, ...more])].filter((commit) => !own.includes(commit));
}

function judgementOf(
  received: Received,
  reasons: readonly Fact[],
): Exclude<Judgement, { readonly kind: "acceptable" }> | null {
  if (!received.isRelated || received.aside?.isRelated === false)
    return { kind: "integrity-lost", fact: unrelatedHistory };
  const all = [...reasons, ...reasonsOf(received)];
  return all.length > 0 ? { kind: "correctable", reasons: all } : null;
}

/** What the unit is after the commits of a delivery came, and what it is. */
export function judged(
  change: StartedChange,
  to: OccurrenceId,
  received: Received,
  reasons: readonly Fact[],
  now: string,
): { readonly change: Change; readonly judgement: Judgement } {
  const next: Change = {
    ...change,
    loose: looseWith(change, received),
    occurrences: change.occurrences.map((each) =>
      isOpenAs(to)(each) ? { ...each, points: pointsWith(each, received) } : each,
    ),
  };
  const wrong = judgementOf(received, reasons);
  if (wrong !== null) return { change: next, judgement: wrong };
  const { commit: tip, own } = received;
  const isNew = own.length > 0 && tip !== currentVersion(change);
  const versions = isNew ? [...change.versions, { tip, promotedAt: now }] : change.versions;
  const version = versions.at(-1)?.tip ?? null;
  // Until there are pull requests, no version is in one.
  const exists = version !== null;
  return {
    change: { ...next, versions },
    judgement: {
      kind: "acceptable",
      version,
      change: { produced: exists, exists, hasPullRequest: false },
    },
  };
}

/** The same, when it could only read, and did more. `commits`: the ones that it made, if they came. */
export const changedByReader = (
  change: Change,
  to: OccurrenceId,
  commits: readonly string[],
): { readonly change: Change; readonly judgement: Judgement } => ({
  change: {
    ...change,
    occurrences: change.occurrences.map((each) =>
      isOpenAs(to)(each)
        ? { ...each, points: withRefused(each.points, commits, "content-changed") }
        : each,
    ),
  },
  judgement: { kind: "integrity-lost", fact: contentChanged },
});
