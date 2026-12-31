import type { NotDone, SandboxWorkspace } from "../../src/application/ports.ts";
import type { CheckoutState } from "../../src/domain/inspection.ts";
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
  /** The commit of what is in no commit, which is in the graph. null: it cannot be made. */
  rest: string | null;
  checkout: Checkout | null;
  /** The commands that never run any more. */
  ended: Set<string>;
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
  rest: null,
  checkout: null,
  ended: new Set(),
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
    const trouble = state.troubles.shift() ?? (state.isBroken ? "refused" : null);
    if (trouble === "silent" || trouble === "refused") return { kind: trouble };
    const isDone = work(state, trouble === "late") !== false;
    if (trouble === "late") return { kind: "silent" };
    return { kind: isDone ? "done" : "refused" };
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
    async read({ sandbox }) {
      const { checkout } = sandboxes.get(sandbox)!;
      const end = await act(sandbox, () => checkout !== null);
      if (end.kind !== "done") return end;
      const { commit, left } = checkout!;
      sandboxes.get(sandbox)!.onRead();
      const nothing = { total: 0, names: [] };
      const state: CheckoutState = {
        head: commit,
        branch: commit,
        isOnBranch: true,
        hasStash: false,
        isOperationPending: false,
        uncommitted: nothing,
        untracked: nothing,
        nested: nothing,
        ...left,
      };
      return { kind: "read", state };
    },
    async commitRest({ sandbox, base }) {
      const { rest } = sandboxes.get(sandbox)!;
      const end = await act(sandbox, () => rest !== null);
      if (end.kind !== "done") return end;
      const { parents } = graph.get(rest!)!;
      if (rest !== base && !parents.includes(base)) throw new Error(`${rest} is not over ${base}`);
      return { kind: "committed", commit: rest! };
    },
    async take({ sandbox, commits, known, into }) {
      sandboxes.get(sandbox)!.onTake();
      // As in a bundle, a commit that comes before a known one is not there.
      const left = new Set(known.flatMap(historyIn(graph)));
      const end = await act(
        sandbox,
        () => void deliveries.set(into, new Set(commits.filter((each) => !left.has(each)))),
      );
      return end.kind === "done" && sandboxes.get(sandbox)!.isTooLarge
        ? { kind: "too-large" }
        : end;
    },
  };
}
