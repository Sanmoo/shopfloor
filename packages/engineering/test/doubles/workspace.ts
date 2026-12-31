import type { InSandbox, SandboxWorkspace } from "../../src/application/ports.ts";
import type { Graph, LocalState } from "./repositories.ts";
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
};
/** What a sandbox has. The test writes the first two. */
export type SandboxState = {
  /** What the next acts answer, in order. `late`: `silent`, and the command only arrives in `arrive`. */
  troubles: ("silent" | "refused" | "late")[];
  /** Its disk takes nothing any more. */
  isBroken: boolean;
  checkout: Checkout | null;
  /** The commands that never run any more. */
  ended: Set<string>;
  /** The commands that were late arrive. */
  arrive: () => void;
};

export const emptySandbox = (): SandboxState => ({
  troubles: [],
  isBroken: false,
  checkout: null,
  ended: new Set(),
  arrive: () => {},
});

/** The code of the bundle comes from the graph, which is the one of the whole test. */
export function workspaceInMemory(
  graph: Graph,
  { bundles }: LocalState,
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
    };
  }

  async function act(
    sandbox: string,
    work: (state: SandboxState, isLate: boolean) => boolean | void,
  ): Promise<InSandbox> {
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
    check: ({ sandbox }) => act(sandbox, ({ checkout }) => checkout !== null),
  };
}
