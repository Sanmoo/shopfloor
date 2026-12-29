import { runCommand } from "@factory/shared/command";
import { describe } from "@factory/shared/log";
import { argumentsOf, bubblewrap, factoryNode } from "./space.ts";

/** One text for each reason why this machine cannot isolate an agent. `bwrap`: only a test changes it. */
export async function checkIsolation(bwrap: string = bubblewrap): Promise<readonly string[]> {
  const outcome = await runCommand({
    file: bwrap,
    args: argumentsOf({
      variables: {},
      folders: [],
      workingDirectory: "/",
      program: [factoryNode, "--eval", ""],
    }),
    cwd: "/",
    env: {},
    timeoutSeconds: 10,
    maxOutputBytes: 64 * 1024,
  });
  if (outcome.kind === "exited" && outcome.code === 0) return [];
  if (outcome.kind === "not-started" && outcome.reason.endsWith("ENOENT")) {
    return ["O programa `bwrap` não foi encontrado. Instale o pacote `bubblewrap`."];
  }
  const error = outcome.kind === "exited" ? describe(outcome.stderr.trim()) : outcome.kind;
  return [
    `O \`bwrap\` não consegue isolar processos nesta máquina: ${error}. Libere os namespaces de usuário. No Ubuntu, eles são bloqueados por \`kernel.apparmor_restrict_unprivileged_userns\`.`,
  ];
}
