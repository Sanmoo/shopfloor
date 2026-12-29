import { createMutex } from "@factory/shared/mutex";
import type { Diagnostic } from "../../src/api/types.ts";
import type { DefinitionSource } from "../../src/application/ports.ts";
import type { ExampleFiles } from "../domain/example.ts";

/** What the test writes. `tips`: by the name of the branch. `commits`: the files of each one. */
export type SourceState = {
  tips: Readonly<Record<string, string>>;
  commits: Readonly<Record<string, ExampleFiles>>;
  /** Why nothing can be read now. */
  problem: Diagnostic | null;
  /** What every call waits for. */
  wait(): Promise<void>;
};

export function sourceInMemory(state: SourceState): DefinitionSource {
  /** Below the position of every module: it throws if one of their mutexes is in hand. */
  const withoutMutex = createMutex(0.5);

  /** What `known` has under this name, unless nothing can be read. */
  async function find<T>(known: Readonly<Record<string, T>>, name: string) {
    await withoutMutex(async () => undefined);
    await state.wait();
    if (state.problem) return { kind: "not-read", problem: state.problem } as const;
    const found = known[name];
    if (found === undefined) throw new Error(`the test did not write ${name}`);
    return { kind: "found", found } as const;
  }

  return {
    async tip({ branch }) {
      const tip = await find(state.tips, branch);
      return tip.kind === "not-read" ? tip : { kind: "read", commit: tip.found };
    },
    async withCommit({ commit }, work) {
      const listed = await find(state.commits, commit);
      if (listed.kind === "not-read") return listed;
      const files = Object.entries(listed.found);
      return await work({
        files: files.map(([path, { content, kind = "file", size }]) => ({
          path,
          kind,
          size: size ?? Buffer.byteLength(content),
        })),
        async read() {
          const again = await find(state.commits, commit);
          if (again.kind === "not-read") return again;
          return {
            kind: "read",
            files: new Map(files.map(([path, { content }]) => [path, Buffer.from(content)])),
          };
        },
      });
    },
  };
}
