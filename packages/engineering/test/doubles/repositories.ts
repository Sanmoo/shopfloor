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
    readonly isEmergency?: true;
    readonly largeFiles?: readonly string[];
    /** Only of a commit of the agent. */
    readonly message?: string;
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
  /** The same, of every check and of every bundle. */
  checking: "failed" | "damaged" | null;
  bundling: "damaged" | "full" | "path-refused" | "failed" | null;
  /** The commits of each bundle that is lent now, by its path. */
  readonly bundles: Map<string, ReadonlySet<string>>;
  /** The same, of what comes from a sandbox. */
  readonly deliveries: Map<string, ReadonlySet<string>>;
  /** What every try to keep a commit that is already there answers. null: it works. */
  keeping: "damaged" | "full" | "failed" | null;
  /** What every delivery that arrives answers, and every reading of commits. null: it works. */
  receiving: "damaged" | "full" | "failed" | null;
  /** What of the commits cannot be read. */
  studying: "history" | "commits" | "files" | "messages" | "workflows" | null;
};

/** The commit, and all that comes before it. */
export const historyIn =
  (graph: Graph) =>
  (commit: string): string[] => [commit, ...graph.get(commit)!.parents.flatMap(historyIn(graph))];

export function localRepositoriesInMemory(
  graph: Graph,
  provider: GitHubState,
  state: LocalState,
  writes: Writes,
): Omit<LocalRepositories, "recover"> {
  const refOf = ({ unit, commit }: { unit: string; commit: string }) =>
    `refs/units/${unit}/${commit}`;
  const at = (number: number) => {
    const found = state.repositories.get(number);
    if (found === undefined) throw new Error(`the repository ${number} is not there`);
    return found;
  };
  const historyOf = historyIn(graph);
  const between = (commit: string, without: readonly string[]) => {
    const others = without.flatMap(historyOf);
    return historyOf(commit).filter((each) => !others.includes(each));
  };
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
      if (unit !== null) refs.set(refOf({ unit, commit }), commit);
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
    async check({ number, unit, commit }) {
      reach(writes);
      if (state.checking) return { kind: state.checking };
      const { objects, refs } = at(number);
      const isKept = refs.get(refOf({ unit, commit })) === commit;
      const isWhole = isKept && historyOf(commit).every((each) => objects.has(each));
      return { kind: isWhole ? "whole" : "damaged" };
    },
    async keepWhole({ number, unit, commit }) {
      reach(writes);
      if (state.keeping) return { kind: state.keeping };
      const { objects, refs } = at(number);
      if (!historyOf(commit).every((each) => objects.has(each))) return { kind: "missing" };
      refs.set(refOf({ unit, commit }), commit);
      writes.done += 1;
      return { kind: "kept" };
    },
    async receive({ number, unit, commits }, take) {
      reach(writes);
      const path = `incoming/${state.deliveries.size}`;
      const taken = await take(path);
      const brought = state.deliveries.get(path);
      state.deliveries.delete(path);
      if (taken.kind !== "done") return taken as Exclude<typeof taken, { kind: "done" }>;
      if (state.receiving) return { kind: state.receiving };
      const { objects, refs } = at(number);
      for (const commit of commits) {
        if (!brought!.has(commit)) throw new Error(`${commit} is not in the delivery`);
        for (const each of historyOf(commit)) objects.add(each);
        refs.set(refOf({ unit, commit }), commit);
      }
      writes.done += 1;
      return { kind: "kept" };
    },
    async includes({ tip, commit }) {
      reach(writes);
      if (state.studying === "history") return { kind: "failed" };
      return { kind: historyOf(tip).includes(commit) ? "yes" : "no" };
    },
    async commitsIn({ commit, without }) {
      reach(writes);
      if (state.studying === "commits") return { kind: "failed" };
      const commits = between(commit, without);
      const isRelated = historyOf(commit).length > commits.length;
      return { kind: "read", commits, isRelated };
    },
    async faultsIn({ commit, without }) {
      reach(writes);
      if (state.studying === "files") return { kind: "failed" };
      const commits = between(commit, [without]);
      const emergencies = commits.filter((each) => graph.get(each)!.isEmergency);
      const largeFiles = commits.flatMap((each) => graph.get(each)!.largeFiles ?? []);
      return { kind: "read", emergencies, largeFiles };
    },
    async messagesIn({ commit, without }) {
      reach(writes);
      if (state.studying === "messages") return { kind: "failed" };
      const messages = between(commit, [without]).flatMap((each) => {
        const { message } = graph.get(each)!;
        return message === undefined ? [] : [{ commit: each, message }];
      });
      return { kind: "read", messages };
    },
    async workflowsIn({ commit, without }) {
      reach(writes);
      if (state.studying === "workflows") return { kind: "failed" };
      const [one, other] = [commit, without].map((each) => graph.get(each)!.files);
      const paths = Object.keys({ ...one, ...other }).filter(
        (path) => path.startsWith(".github/workflows/") && one![path] !== other![path],
      );
      return { kind: "read", paths };
    },
    async bundle({ number, unit, commit, others }, use) {
      reach(writes);
      if (state.bundling) return { kind: state.bundling };
      const { refs } = at(number);
      const commits = [commit, ...others];
      if (!commits.every((each) => refs.has(refOf({ unit, commit: each }))))
        return { kind: "damaged" };
      const path = `incoming/${state.bundles.size}`;
      state.bundles.set(path, new Set(commits));
      try {
        return { kind: "used", answer: await use(path) };
      } finally {
        state.bundles.delete(path);
      }
    },
  };
}
