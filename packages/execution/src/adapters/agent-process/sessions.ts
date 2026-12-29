import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { AgentSessions } from "../../application/agent-port.ts";
import { readSession } from "../pi/session.ts";
import { sessionsOf } from "./space.ts";

/** `directory`: `records/execution`. */
export const agentSessions = (directory: string): AgentSessions => ({
  async left(invocation) {
    const folder = sessionsOf(directory, invocation);
    try {
      // The agent writes here, and a link of its own could lead to any file of the machine: a link is neither a folder nor a file.
      const owners = (await readdir(folder, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory())
        .map(({ name }) => name);
      const left = owners.map(async (owner) =>
        (await readdir(join(folder, owner), { withFileTypes: true }))
          .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
          .map(({ name }) => ({
            delegation: owner === "activity" ? null : owner,
            path: join(folder, owner, name),
          })),
      );
      return (await Promise.all(left)).flat();
    } catch (error) {
      // The Controller may end before the process of a recorded invocation exists.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  },
  messages: async (path) => readSession(await readFile(path, "utf8")),
});
