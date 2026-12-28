import type { InstallationFolder } from "../../src/application/ports.ts";

/** What the doubles of one test share. After `last` writes the process falls: every call throws. */
export type Writes = { done: number; last: number };

/** `files`: the content of each file, by the path, and null for a folder. */
export function folderInMemory(
  files: Map<string, string | null>,
  writes: Writes = { done: 0, last: Number.POSITIVE_INFINITY },
): InstallationFolder {
  const reach = () => {
    if (writes.done >= writes.last) throw new Error("the process fell");
  };
  const write = (path: string, content: string | null) => {
    reach();
    files.set(path, content);
    writes.done += 1;
  };
  return {
    async has(path) {
      reach();
      return files.has(path);
    },
    createFolder: async (path) => write(path, null),
    write: async (path, content) => write(path, content),
    async read(path) {
      reach();
      const content = files.get(path);
      return typeof content === "string"
        ? { kind: "read", content: Buffer.from(content) }
        : { kind: "unreadable", reason: "o arquivo não existe" };
    },
  };
}
