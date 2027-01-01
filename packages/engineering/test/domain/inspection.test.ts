import { expect, test } from "vitest";
import type { Point } from "../../src/domain/change.ts";
import type { StartedChange } from "../../src/domain/delivery.ts";
import {
  type CheckoutState,
  judged,
  reasonsIn,
  reasonsInMessages,
  type Received,
} from "../../src/domain/inspection.ts";

const now = "2026-12-26T10:00:00.000Z";
const nothing = { total: 0, names: [] };
const clean: CheckoutState = {
  head: "c1",
  branch: "c1",
  onlyThere: { commits: [], isCut: false },
  isOnBranch: true,
  hasStash: false,
  isOperationPending: false,
  uncommitted: nothing,
  untracked: nothing,
  nested: nothing,
};

const names = ["a.ts", "b`.ts"];
test.for<{ code: string; state: Partial<CheckoutState>; text: string; toReader?: string }>([
  {
    code: "operation-in-progress",
    state: { isOperationPending: true },
    text: "A rebase, merge or cherry-pick is not finished. Finish or abort it.",
    toReader: "A rebase, merge or cherry-pick is not finished. Abort it.",
  },
  {
    code: "not-on-branch",
    state: { isOnBranch: false },
    text: "HEAD is not on the branch `factory/42`. Go back to it, with your commits there.",
    toReader: "HEAD is not on the branch `factory/42`. Go back to it.",
  },
  {
    code: "uncommitted-changes",
    state: { uncommitted: { total: 2, names } },
    text: "These files have changes that are not committed: `a.ts`, `b.ts`. Commit or undo them. `git status` may not show all of them.",
  },
  {
    code: "untracked-files",
    state: { untracked: { total: 23, names: Array.from({ length: 20 }, () => "n") } },
    text: `These new files are not committed, and no .gitignore covers them: ${"`n`, ".repeat(19)}\`n\` and 3 more. Commit, ignore or delete them.`,
    toReader: `These new files are not committed, and no .gitignore covers them: ${"`n`, ".repeat(19)}\`n\` and 3 more. Delete them.`,
  },
  {
    code: "untracked-files",
    state: { nested: { total: 1, names: ["web/"] } },
    text: "The files in these folders are not in your commits, because each folder has a Git repository of its own: `web/`. To keep them, delete the `.git` of the folder, run `git rm -r --cached --ignore-unmatch` on the folder, and commit its files: `git add` skips the ones that a .gitignore covers. If you do not need them, delete the folder. If it is a submodule, bring it with `git submodule update --init`, and leave it clean, at a commit that its own repository has.",
    toReader:
      "These folders have a Git repository of their own: `web/`. Delete them. If one is a submodule, leave it as it was.",
  },
  {
    code: "stash-pending",
    state: { hasStash: true },
    text: "There is a stash. Apply and commit it, or drop it.",
    toReader: "There is a stash. Drop it.",
  },
])("the agent reads why, in $code", ({ code, state, text, toReader = text }) => {
  const told = (mayModify: boolean) => reasonsIn({ ...clean, ...state }, "factory/42", mayModify);
  expect(told(true)).toEqual([{ code, text }]);
  expect(told(false)).toEqual([{ code, text: toReader }]);
});

test("the agent reads which commits would close an issue, and how to write their messages again", () => {
  const closings = [
    { commit: "1111111aaaa", text: "Fixes #12" },
    { commit: "2222222bbbb", text: "closes\n#3" },
  ];
  expect(reasonsInMessages(closings, "3333333cccc")).toEqual([
    {
      code: "closes-issue",
      text: "When your work is merged, GitHub would close an issue or a pull request because of the messages of these commits: 1111111 says `Fixes #12`, 2222222 says `closes #3`. Change only these messages, and keep the rest of what each one says: take out the form of `close`, `fix` or `resolve` that comes right before the issue, as in `For #12`. Do it also if it is the issue of your task: the pull request closes it. Use `git commit --amend` with `--message` for the last commit. For an earlier one, use `git rebase --interactive --rebase-merges`, with `GIT_SEQUENCE_EDITOR` set to a command that adds a line `break` after the line of each of these commits, also of a `merge`, and amend each one where it stops. Right after that, `git diff 3333333 HEAD` must show nothing.",
    },
  ]);
});

const builder = { run: "r1", position: "0" };
const point = (commit: string, other: Partial<Point> = {}): Point => ({
  commit,
  isEmergency: false,
  refusal: null,
  ...other,
});
const refused = (commit: string) => point(commit, { refusal: "unrelated-history" });
function changeWith(other: Partial<StartedChange>, points: readonly Point[] = []): StartedChange {
  return {
    asked: { definition: "d1", target: "app", ticketSlug: "42", footer: "" },
    repository: "acme/app",
    base: "main",
    branch: "factory/42",
    openPullRequestAs: "draft",
    environment: { from: "target" },
    identity: null,
    startCommit: "a1",
    versions: [],
    loose: [],
    occurrences: [
      {
        ...builder,
        position: "9",
        isOpen: true,
        mayModify: true,
        entry: "a1",
        points: [],
        losses: [],
      },
      { ...builder, isOpen: true, mayModify: true, entry: "a1", points, losses: [] },
    ],
    sandboxes: [],
    left: [],
    looks: [],
    episodes: [],
    debts: [],
    overRuns: [],
    endedAt: null,
    ...other,
  };
}
const came = (commit: string, other: Partial<Received> = {}): Received => ({
  commit,
  isRelated: true,
  own: [commit],
  emergencies: [],
  largeFiles: [],
  aside: null,
  ...other,
});
const wrong = [{ code: "stash-pending", text: "x" }];
const v1 = { tip: "v1", promotedAt: "2026-12-25T10:00:00.000Z" };

test.for<{
  when: string;
  change?: StartedChange;
  received: Received;
  reasons?: typeof wrong;
  kind: string;
  versions?: readonly string[];
  points?: readonly Point[];
  loose?: readonly string[];
}>([
  {
    when: "a new commit",
    received: came("c1"),
    kind: "acceptable",
    versions: ["c1"],
    points: [point("c1")],
  },
  {
    when: "no commit of the agent, although it went back in the history",
    received: came("a0", { own: [] }),
    kind: "acceptable",
    points: [point("a0")],
  },
  {
    when: "the current version again",
    change: changeWith({ versions: [v1] }, [point("v1")]),
    received: came("v1"),
    kind: "acceptable",
    versions: ["v1"],
    points: [point("v1")],
  },
  {
    when: "a commit above the current version, after a refused point",
    change: changeWith({ versions: [v1] }, [point("v1"), refused("x1")]),
    received: came("c1", { own: ["v1", "c1"] }),
    kind: "acceptable",
    versions: ["v1", "c1"],
    points: [point("v1"), refused("x1"), point("c1")],
  },
  {
    when: "loose work that is now in the branch",
    change: changeWith({ loose: ["l1", "l2"] }),
    received: came("c1", { own: ["l1", "c1"] }),
    kind: "acceptable",
    versions: ["c1"],
    points: [point("c1")],
    loose: ["l2"],
  },
  {
    when: "something to correct, with another tip aside",
    received: came("c1", { aside: { commit: "x1", isRelated: true } }),
    reasons: wrong,
    kind: "correctable",
    points: [point("c1")],
    loose: ["x1"],
  },
  {
    when: "the commit of the Factory that the agent got, as it was",
    change: changeWith({}, [point("e1", { isEmergency: true })]),
    received: came("e1", { emergencies: ["e1"] }),
    kind: "correctable",
    points: [point("e1", { isEmergency: true })],
  },
  {
    when: "the commit of the Factory, made again",
    received: came("e2", { emergencies: ["e2"] }),
    kind: "correctable",
    points: [point("e2", { isEmergency: true })],
  },
  {
    when: "a history of its own, for the second time",
    change: changeWith({}, [point("c1"), refused("x1")]),
    received: came("x1", { isRelated: false }),
    reasons: wrong,
    kind: "integrity-lost",
    points: [point("c1"), refused("x1")],
  },
  {
    when: "a good branch, and another tip with a history of its own",
    received: came("c1", { aside: { commit: "x1", isRelated: false } }),
    kind: "integrity-lost",
    points: [refused("x1"), point("c1")],
  },
])(
  "what is kept of $when",
  ({
    change = changeWith({}),
    received,
    reasons = [],
    kind,
    versions = [],
    points = [],
    loose = [],
  }) => {
    const { change: next, judgement } = judged(change, builder, received, reasons, now);
    expect(judgement.kind).toBe(kind);
    expect(next.versions.map(({ tip }) => tip)).toEqual(versions);
    expect(next.occurrences.map((each) => each.points)).toEqual([[], points]);
    expect(next.loose).toEqual(loose);
  },
);

test("a version has the instant when it was promoted, and never changes", () => {
  const change = changeWith({ versions: [v1] });
  const { change: next } = judged(change, builder, came("c1"), [], now);
  expect(next.versions).toEqual([v1, { tip: "c1", promotedAt: now }]);
});
