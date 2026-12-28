import os from "node:os";
import { runCommand } from "@factory/shared/command";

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

/** Everything that this machine lacks to run a Controller, but Node, which was the first to be checked. */
export async function machineProblems(): Promise<string[]> {
  const [git, flock] = await Promise.all([versionOf("git"), versionOf("flock")]);
  const machine = `${os.type()} ${os.machine()}`;
  return [
    ...(machine === "Linux x86_64"
      ? []
      : [`A Factory só roda em Linux x86_64. Esta máquina é ${machine}.`]),
    ...gitProblem(git),
    ...(flock === null
      ? ["O programa `flock` não foi encontrado. Instale o pacote `util-linux`."]
      : []),
  ];
}
