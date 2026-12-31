import { createHash } from "node:crypto";
import type { AgentFolders, SessionStore } from "../../src/application/ports.ts";
import type { AgentMachine, memoryFiles } from "./agent-machine.ts";
import { reach, type Writes } from "./writes.ts";

const kept = "contents/";
const digestOf = (text: string) => createHash("sha256").update(text).digest("hex");

/** `contents/`, `agents/` and `harness/`, over the files of the machine. A write of each one may be the last before a fall. */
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
    const { sessions = [] } = processes.get(invocation) ?? {};
    for (const { path } of sessions.splice(0)) files.texts.delete(path);
  };
  const discardRun = (run: string) => {
    for (const path of files.texts.keys())
      if (path.startsWith(`records/harness/${run}/`)) files.texts.delete(path);
  };
  return {
    sessions: {
      async add({ path }) {
        const text = files.read(path);
        const digest = digestOf(text);
        if (files.isFull) throw new Error("ENOSPC: no space left on device");
        await write(() => files.write(`${kept}${digest}`, text));
        return digest;
      },
      pathOf: (digest) => `${kept}${digest}`,
      async check(digest) {
        const text = files.texts.get(`${kept}${digest}`);
        if (text === undefined) return "missing";
        return digestOf(text) === digest ? "intact" : "altered";
      },
      async copy(digest, into) {
        if (!files.texts.has(`${kept}${digest}`)) return "missing";
        if (files.texts.has(into)) return "file-exists";
        await write(() => files.write(into, files.read(`${kept}${digest}`)));
        return "copied";
      },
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
      discardRun: (run) => write(() => discardRun(run)),
      clean: ({ invocations, runs }) =>
        write(() => {
          invocations.forEach(discard);
          runs.forEach(discardRun);
        }),
    },
  };
}
