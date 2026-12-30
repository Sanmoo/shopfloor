import { closeSync, openSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { onTestFinished } from "vitest";
import type { ProcessIdentity } from "../src/application/agent-port.ts";

/** The names of the programs that run in the space of the agent. */
export function programsIn(space: string): string[] {
  return readdirSync("/proc").flatMap((pid) => {
    try {
      if (readlinkSync(`/proc/${pid}/ns/pid`) !== space) return [];
      const status = readFileSync(`/proc/${pid}/status`, "utf8");
      // One that ended stays there until somebody collects it, and in a container that may be never.
      return status.includes("State:\tZ") ? [] : [/^Name:\t(.*)$/m.exec(status)?.[1] ?? ""];
    } catch {
      // It is not a process, it ended or it belongs to another user.
      return [];
    }
  });
}

/** The space of its own where the agent runs. Only while it is alive. */
export function spaceOf({ processes }: ProcessIdentity): string {
  const files = processes.map(({ pid }) => `/proc/${pid}/ns/pid`);
  const inside = files.find((file) => readlinkSync(file) !== readlinkSync("/proc/self/ns/pid"));
  if (inside === undefined) throw new Error("nobody is in a space of its own");
  // While it is open, Linux does not give its number to the space of another agent.
  const held = openSync(inside, "r");
  onTestFinished(() => closeSync(held));
  return readlinkSync(inside);
}
