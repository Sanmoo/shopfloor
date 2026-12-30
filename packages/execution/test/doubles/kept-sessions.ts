import { createHash } from "node:crypto";
import type { AgentFolders, SessionStore } from "../../src/application/ports.ts";
import type { AgentMachine, memoryFiles } from "./agent-machine.ts";
import { reach, type Writes } from "./writes.ts";

const kept = "contents/";

/** `contents/` and `agents/`, over the files of the machine. A write of each one may be the last before a fall. */
export function sessionsInMemory(
  { files, processes }: Pick<AgentMachine, "processes"> & { files: ReturnType<typeof memoryFiles> },
  writes: Writes,
): { readonly sessions: SessionStore; readonly folders: AgentFolders } {
  async function write(change: () => void) {
    reach(writes);
    change();
    writes.done += 1;
  }
  const discard = (invocation: string) => {
    const { sessions = new Map() } = processes.get(invocation) ?? {};
    for (const path of sessions.values()) files.texts.delete(path);
    sessions.clear();
  };
  return {
    sessions: {
      async add({ path }) {
        const text = files.read(path);
        const digest = createHash("sha256").update(text).digest("hex");
        if (files.isFull) throw new Error("ENOSPC: no space left on device");
        await write(() => files.write(`${kept}${digest}`, text));
        return digest;
      },
      pathOf: (digest) => `${kept}${digest}`,
      remove: (digest) => write(() => files.texts.delete(`${kept}${digest}`)),
      keepOnly: (digests) =>
        write(() => {
          for (const path of files.texts.keys())
            if (path.startsWith(kept) && !digests.has(path.slice(kept.length)))
              files.texts.delete(path);
        }),
    },
    folders: {
      discard: (invocation) => write(() => discard(invocation)),
      clean: ({ invocations }) => write(() => invocations.forEach(discard)),
    },
  };
}
