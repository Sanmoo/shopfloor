import type { LocalRepositories, NotBrought } from "../../src/application/ports.ts";
import { byName, type GitHubState } from "./github.ts";
import { reach, type Writes } from "./writes.ts";

/** The commits of a test, by the hash: GitHub and the Installation have the same ones. */
export type Graph = ReadonlyMap<
  string,
  {
    readonly parents: readonly string[];
    /** The text, by the path. null: a link. */
    readonly files: Readonly<Record<string, string | null>>;
  }
>;

/** What the test writes. */
export type LocalState = {
  /** By the number. */
  readonly repositories: Map<number, { objects: Set<string>; refs: Map<string, string> }>;
  /** What the next commands of the network answer, without working. */
  readonly troubles: NotBrought[];
  /** What every command of the network waits for. */
  wait(): Promise<void>;
  /** How many first copies were done. */
  copies: number;
  /** What every reading of the files of a commit answers. null: it works. */
  reading: "failed" | "too-large" | null;
};

export function localRepositoriesInMemory(
  graph: Graph,
  provider: GitHubState,
  state: LocalState,
  writes: Writes,
): Pick<LocalRepositories, "has" | "copy" | "fetch" | "keep"> {
  const refOf = ({ unit, commit }: { unit: string; commit: string }) =>
    `refs/units/${unit}/${commit}`;
  const at = (number: number) => {
    const found = state.repositories.get(number);
    if (found === undefined) throw new Error(`the repository ${number} is not there`);
    return found;
  };
  /** The commit, and all that comes before it. */
  const historyOf = (commit: string): string[] => [
    commit,
    ...graph.get(commit)!.parents.flatMap(historyOf),
  ];
  async function tipOf({ name, branch }: { name: string; branch: string }) {
    await state.wait();
    reach(writes);
    const trouble = state.troubles.shift();
    if (trouble) return trouble;
    const tip = byName(provider, name)?.branches[branch];
    return tip === undefined ? ({ kind: "failed" } as const) : ({ kind: "found", tip } as const);
  }

  return {
    has(number) {
      reach(writes);
      return state.repositories.has(number);
    },
    async copy({ number, ...from }) {
      const found = await tipOf(from);
      if (found.kind !== "found") return found;
      if (state.repositories.has(number)) throw new Error(`${number} is already there`);
      state.repositories.set(number, {
        objects: new Set(historyOf(found.tip)),
        refs: new Map([[`refs/targets/${from.branch}`, found.tip]]),
      });
      state.copies += 1;
      writes.done += 1;
      return { kind: "copied" };
    },
    async fetch({ number, unit, ...from }) {
      const found = await tipOf(from);
      if (found.kind !== "found") return found;
      const { tip: commit } = found;
      const { objects, refs } = at(number);
      for (const one of historyOf(commit)) objects.add(one);
      refs.set(refOf({ unit, commit }), commit);
      refs.set(`refs/targets/${from.branch}`, commit);
      writes.done += 1;
      return { kind: "kept", commit };
    },
    async keep({ number, unit, commit }) {
      reach(writes);
      const { objects, refs } = at(number);
      if (!objects.has(commit)) return { kind: "failed" };
      refs.set(refOf({ unit, commit }), commit);
      writes.done += 1;
      return { kind: "kept" };
    },
  };
}
