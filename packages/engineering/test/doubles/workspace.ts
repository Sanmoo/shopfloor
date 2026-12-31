import type { NotDone, SandboxWorkspace } from "../../src/application/ports.ts";
import type { CheckoutState, TipsRead } from "../../src/domain/inspection.ts";
import { type Graph, historyIn, type LocalState } from "./repositories.ts";
import { reach, type Writes } from "./writes.ts";

type Fill = Parameters<SandboxWorkspace["fill"]>[0];
/** What is in the checkout. The agent changes `commit` and `files`. */
export type Checkout = {
  branch: string;
  commit: string;
  /** The tip of each branch of `origin`. */
  origin: Record<string, string>;
  loose: readonly string[];
  files: Record<string, string | null>;
  /** What else the agent left. */
  left: Partial<CheckoutState>;
};
/** What a sandbox has. The test writes the first two. */
export type SandboxState = {
  /** What the next acts answer, in order. `late`: `silent`, and the command only arrives in `arrive`. */
  troubles: ("silent" | "refused" | "late")[];
  /** Its disk takes nothing any more. */
  isBroken: boolean;
  /** What it delivers is over the limit. */
  isTooLarge: boolean;
  /** The same, only with this commit. */
  largeCommit: string | null;
  /** The commit of what is in no commit, which is in the graph. null: it cannot be made. */
  rest: string | null;
  /** What cannot be in it. */
  names: readonly string[];
  checkout: Checkout | null;
  /** The commands that never run any more. */
  ended: Set<string>;
  /** The most that each reading of the commits, and each delivery, may take there. */
  seconds: (number | undefined)[];
  /** What every act waits for. */
  delay: () => Promise<void>;
  /** What happens after it answers a check. */
  onCheck: () => void;
  /** What happens after it says what it has. */
  onRead: () => void;
  /** What happens while it gives its commits. */
  onTake: () => void;
  /** The commands that were late arrive. */
  arrive: () => void;
};

export const emptySandbox = (): SandboxState => ({
  troubles: [],
  isBroken: false,
  isTooLarge: false,
  largeCommit: null,
  rest: null,
  names: [],
  checkout: null,
  ended: new Set(),
  seconds: [],
  delay: async () => {},
  onCheck: () => {},
  onRead: () => {},
  onTake: () => {},
  arrive: () => {},
});

/** The code of the bundle comes from the graph, which is the one of the whole test. */
export function workspaceInMemory(
  graph: Graph,
  { bundles, deliveries }: LocalState,
  sandboxes: Map<string, SandboxState>,
  writes: Writes,
): SandboxWorkspace {
  function put(state: SandboxState, commits: ReadonlySet<string>, to: Fill): void {
    if (state.ended.has(to.command)) return;
    for (const each of [to.commit, to.startCommit, ...to.loose])
      if (!commits.has(each)) throw new Error(`${each} is not in the bundle`);
    state.checkout = {
      branch: to.branch,
      commit: to.commit,
      origin: { [to.base]: to.startCommit },
      loose: to.loose,
      files: { ...graph.get(to.commit)!.files },
      left: {},
    };
  }

  async function act(
    sandbox: string,
    work: (state: SandboxState, isLate: boolean) => boolean | void,
  ): Promise<{ readonly kind: "done" } | NotDone> {
    reach(writes);
    const state = sandboxes.get(sandbox)!;
    await state.delay();
    const trouble = state.troubles.shift() ?? (state.isBroken ? "refused" : null);
    if (trouble === "silent" || trouble === "refused") return { kind: trouble };
    const isDone = work(state, trouble === "late") !== false;
    if (trouble === "late") return { kind: "silent" };
    return { kind: isDone ? "done" : "refused" };
  }

  /** As `git` lists them: without what comes before a known one. */
  function tipsIn({ commit, left }: Checkout, known: readonly string[]): TipsRead {
    const { head = commit, branch = commit } = left;
    const old = new Set(known.flatMap(historyIn(graph)));
    const all = [head, branch].flatMap((tip) => (tip === null ? [] : historyIn(graph)(tip)));
    const commits = [...new Set(all)]
      .filter((each) => !old.has(each))
      .map((each) => ({ commit: each, subject: `make ${each}` }));
    return { head, branch, onlyThere: { commits, isCut: false } };
  }

  return {
    checkout: "/workspace/checkout",
    fill: (to) =>
      act(to.sandbox, (state, isLate) => {
        const commits = bundles.get(to.bundle)!;
        if (isLate) state.arrive = () => put(state, commits, to);
        else put(state, commits, to);
        writes.done += 1;
      }),
    end: ({ sandbox, command }) => act(sandbox, ({ ended }) => void ended.add(command)),
    check: ({ sandbox }) =>
      act(sandbox, ({ checkout, onCheck }) => {
        onCheck();
        return checkout !== null;
      }),
    async read({ sandbox, known }) {
      const { checkout } = sandboxes.get(sandbox)!;
      const end = await act(sandbox, () => checkout !== null);
      if (end.kind !== "done") return end;
      sandboxes.get(sandbox)!.onRead();
      const nothing = { total: 0, names: [] };
      const state: CheckoutState = {
        ...tipsIn(checkout!, known),
        isOnBranch: true,
        hasStash: false,
        isOperationPending: false,
        uncommitted: nothing,
        untracked: nothing,
        nested: nothing,
        ...checkout!.left,
      };
      return { kind: "read", state };
    },
    async tips({ sandbox, known, seconds }) {
      sandboxes.get(sandbox)!.seconds.push(seconds);
      const { checkout } = sandboxes.get(sandbox)!;
      const end = await act(sandbox, () => checkout !== null);
      if (end.kind !== "done") return end;
      return { kind: "read", tips: tipsIn(checkout!, known) };
    },
    async commitRest({ sandbox, base }) {
      const { rest, names } = sandboxes.get(sandbox)!;
      const end = await act(sandbox, () => rest !== null);
      if (end.kind === "refused") return { ...end, names };
      if (end.kind !== "done") return { kind: "silent" };
      const { parents } = graph.get(rest!)!;
      if (rest !== base && !parents.includes(base)) throw new Error(`${rest} is not over ${base}`);
      return { kind: "committed", commit: rest! };
    },
    async take({ sandbox, commits, known, into, seconds }) {
      sandboxes.get(sandbox)!.seconds.push(seconds);
      sandboxes.get(sandbox)!.onTake();
      // As in a bundle, a commit that comes before a known one is not there.
      const left = new Set(known.flatMap(historyIn(graph)));
      const end = await act(
        sandbox,
        () => void deliveries.set(into, new Set(commits.filter((each) => !left.has(each)))),
      );
      const { isTooLarge, largeCommit } = sandboxes.get(sandbox)!;
      return end.kind === "done" && (isTooLarge || commits.some((each) => each === largeCommit))
        ? { kind: "too-large" }
        : end;
    },
  };
}
