import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { AgentFolders } from "../../application/ports.ts";

/** `directory`: `records/execution`. */
export function agentFolders(directory: string): AgentFolders {
  const erase = (...path: string[]) =>
    rm(join(directory, ...path), { recursive: true, force: true });
  return {
    discard: (invocation) => erase("agents", invocation),
    discardRun: (run) => erase("harness", run),
    async clean({ invocations, runs }) {
      await erase("outgoing");
      for (const invocation of invocations) await erase("agents", invocation);
      for (const run of runs) await erase("harness", run);
    },
  };
}
