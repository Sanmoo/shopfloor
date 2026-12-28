import type { InstallationFolder } from "../../src/application/ports.ts";
import { reach, type Writes } from "./writes.ts";

/** `files`: the content of each file, by the path, and null for a folder. */
export function folderInMemory(
  files: Map<string, string | null>,
  writes: Writes,
): InstallationFolder {
  const write = (path: string, content: string | null) => {
    reach(writes);
    files.set(path, content);
    writes.done += 1;
  };
  return {
    async has(path) {
      reach(writes);
      return files.has(path);
    },
    createFolder: async (path) => write(path, null),
    write: async (path, content) => write(path, content),
    async read(path) {
      reach(writes);
      const content = files.get(path);
      return typeof content === "string"
        ? { kind: "read", content: Buffer.from(content) }
        : { kind: "unreadable", reason: "o arquivo não existe" };
    },
  };
}
