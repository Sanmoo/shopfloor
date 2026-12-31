import { type ChildProcess, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, type Log } from "@factory/shared/log";
import type { AgentOrder, AgentProcesses } from "../../application/agent-port.ts";
import { usesClaudeCode } from "../../domain/claude-code.ts";
import { bridge as ownBridge, hasClaudeCode } from "./bridge.ts";
import { converse, neverStarted } from "./channel.ts";
import { machineProcesses, markVariable } from "./machine.ts";
import {
  agentProgram,
  argumentsOf,
  bubblewrap,
  continuedSession,
  release,
  sessionsOf,
  spaceFor,
} from "./space.ts";

type Deps = {
  /** `records/execution`. */
  readonly directory: string;
  readonly log: Log;
};
/** Only a test changes them. */
type Changes = {
  readonly bwrap: string;
  /** What comes after `--`. */
  readonly program: readonly string[];
  /** The folder in the place of `/proc`. */
  readonly proc: string;
  /** The folder of the bridge. */
  readonly bridge: string;
};

export function agentProcesses(
  { directory, log }: Deps,
  {
    bwrap = bubblewrap,
    program = agentProgram,
    proc = "/proc",
    bridge = ownBridge,
  }: Partial<Changes> = {},
): AgentProcesses {
  const machine = machineProcesses(proc);
  const installation = createHash("sha256").update(directory).digest("hex").slice(0, 16);
  const markOf = (invocation: string) => `${installation}/${invocation}`;

  function prepareFolders({ invocation, run, session }: AgentOrder) {
    const folders = {
      pi: join(directory, "harness", run, "pi"),
      projects: join(directory, "harness", run, "projects"),
      sessions: sessionsOf(directory, invocation),
      toolOutputs: join(directory, "agents", invocation, "tool-outputs"),
    };
    for (const folder of Object.values(folders)) {
      mkdirSync(folder, { recursive: true, mode: 0o700 });
    }
    if (session !== null) {
      const copy = join(folders.sessions, continuedSession);
      mkdirSync(dirname(copy), { recursive: true, mode: 0o700 });
      // Nothing happens when the caller already left it there.
      copyFileSync(session.file, copy);
    }
    return folders;
  }

  return {
    create(order, host) {
      const { profile } = order.profile;
      if (usesClaudeCode(profile) && !hasClaudeCode(bridge)) {
        return neverStarted(
          `O Claude Code não está instalado nesta Release, e o perfil \`${profile.name}\` usa ele. Pare a Factory e rode \`npm ci --omit=dev\` em \`${release}\`.`,
        );
      }
      const mark = markOf(order.invocation);
      const folders = prepareFolders(order);
      const { space, inside } = spaceFor(order, folders, program, mark);
      let child: ChildProcess;
      try {
        child = spawn(bwrap, argumentsOf(space), {
          stdio: ["ignore", "ignore", "pipe", "ipc"],
          env: { [markVariable]: mark },
        });
      } catch (error) {
        return neverStarted(describe(error));
      }
      return converse(child, inside, host, {
        identify: () => machine.identify(mark),
        report: (error) =>
          log({ code: "agent-process-failed", invocation: order.invocation, error }),
      });
    },
    read: async (invocation, identity) => machine.read(markOf(invocation), identity),
    kill: async (invocation, identity) => machine.kill(markOf(invocation), identity),
  };
}
