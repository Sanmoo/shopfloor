import type { CommittedFiles, DefinitionFiles } from "../../src/application/ports.ts";
import type { Graph, LocalState } from "./repositories.ts";

type Files = Readonly<Record<string, string | null>>;

const filesOf = (files: Files) =>
  Object.entries(files).map(([path, text]) => ({
    path,
    content: text === null ? null : new TextEncoder().encode(text),
    executable: false,
  }));

export function committedFilesInMemory(
  graph: Graph,
  state: LocalState,
): Pick<CommittedFiles, "readFolder"> {
  return {
    async readFolder({ number, commit, folder }) {
      if (state.reading) return { kind: state.reading };
      if (!state.repositories.get(number)!.objects.has(commit)) return { kind: "damaged" };
      const inside = filesOf(graph.get(commit)!.files).flatMap(({ path, ...file }) =>
        path.startsWith(`${folder}/`) ? [{ ...file, path: path.slice(folder.length + 1) }] : [],
      );
      return inside.length === 0 ? { kind: "missing" } : { kind: "read", files: inside };
    },
  };
}

/** By `<version>/<folder>`. What is not there is damaged. */
export type DefinitionState = Map<string, Files>;

export function definitionFilesInMemory(state: DefinitionState): DefinitionFiles {
  return {
    async read({ version, folder }) {
      const files = state.get(`${version}/${folder}`);
      return files ? { kind: "read", files: filesOf(files) } : { kind: "unreadable" };
    },
  };
}
