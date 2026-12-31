import type { CommitExports } from "../../src/application/ports.ts";
import { type Graph, historyIn, type LocalState } from "./repositories.ts";

/** What is in each folder of the team: each file, with the references that it has. */
export type FolderState = Map<string, Map<string, readonly string[]>>;

export function commitExportsInMemory(
  graph: Graph,
  { repositories }: LocalState,
  folders: FolderState,
): CommitExports {
  const historyOf = historyIn(graph);
  return {
    isFolder: async (path) => folders.has(path),
    async list({ number, unit, base, startCommit, known }) {
      const { refs } = repositories.get(number)!;
      const except = (without: readonly string[]) => {
        const behind = new Set(without.flatMap(historyOf));
        return [...refs].flatMap(([name, commit]) =>
          name.startsWith(`refs/units/${unit}/`) && !behind.has(commit) ? [commit] : [],
        );
      };
      const target = refs.get(`refs/targets/${base}`)!;
      return {
        commits: except([startCommit]),
        others: except([startCommit, target, ...known]),
      };
    },
    async write({ unit, names, into }) {
      const files = folders.get(into)!;
      const file = `${unit}.bundle`;
      if (files.has(file)) return { kind: "file-exists" };
      files.set(file, names);
      return { kind: "written", file: `${into}/${file}` };
    },
  };
}
