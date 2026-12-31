import os from "node:os";
import type { Installation } from "@factory/administration/module";
import { rootTooLong } from "@factory/cli/module";
import { runCommand } from "@factory/shared/command";
import type { Modules } from "./modules.ts";

/** What the program says of its version. null: the machine does not have it. */
async function versionOf(program: string): Promise<string | null> {
  const outcome = await runCommand({
    file: program,
    args: ["--version"],
    cwd: "/",
    env: {},
    timeoutSeconds: 10,
    maxOutputBytes: 10_000,
  });
  if (outcome.kind === "not-started") return null;
  if (outcome.kind === "exited" && outcome.code === 0) return outcome.stdout.toString();
  throw new Error(`${program} did not say its version`, { cause: outcome });
}

function gitProblem(said: string | null): string[] {
  const install = "Instale a versão 2.47 ou posterior.";
  if (said === null) return [`O \`git\` não foi encontrado. ${install}`];
  const [version = said, major, minor] = /(\d+)\.(\d+)[\d.]*/.exec(said) ?? [];
  const isRecent = Number(major) > 2 || (Number(major) === 2 && Number(minor) >= 47);
  return isRecent ? [] : [`O \`git\` ${version} é antigo. ${install}`];
}

/** What this machine lacks to have the lock. */
export async function lockProblems(): Promise<string[]> {
  const isMissing = (await versionOf("flock")) === null;
  return isMissing ? ["O programa `flock` não foi encontrado. Instale o pacote `util-linux`."] : [];
}

/** Everything that keeps a Controller from running here, but Node, which was the first to be checked. */
export async function machineProblems(
  socket: ReturnType<Installation["socket"]>,
  { machineChecks }: Pick<Modules, "machineChecks">,
): Promise<string[]> {
  const [git, ofLock, ofModules] = await Promise.all([
    versionOf("git"),
    lockProblems(),
    machineChecks(),
  ]);
  const machine = `${os.type()} ${os.machine()}`;
  return [
    ...(machine === "Linux x86_64"
      ? []
      : [`A Factory só roda em Linux x86_64. Esta máquina é ${machine}.`]),
    ...gitProblem(git),
    ...ofLock,
    ...ofModules,
    ...(socket.kind === "root-too-long" ? [rootTooLong(socket.socketBytes)] : []),
  ];
}
