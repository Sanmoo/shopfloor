import { runCommand, type Outcome } from "@factory/shared/command";
import { describe } from "@factory/shared/log";
import { argumentsOf, bubblewrap, factoryNode } from "./space.ts";

/** What `bwrap` says when the system does not let it create a namespace, or prepare the one that it created. */
const ofNamespaces = /namespace|userns|user ns|pid ns|[ug]id map|setgroups|slave/;

function errorOf(outcome: Outcome): string {
  if (outcome.kind === "exited") return describe(outcome.stderr.trim());
  return outcome.kind === "not-started" ? outcome.reason : outcome.kind;
}

/** One text for each reason why this machine cannot isolate an agent. Throws when `bwrap` does not answer: a slow machine may still serve. Only a test
 *  changes the parameters. */
export async function checkIsolation(
  bwrap: string = bubblewrap,
  timeoutSeconds = 10,
): Promise<readonly string[]> {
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
    timeoutSeconds,
    maxOutputBytes: 64 * 1024,
  });
  if (outcome.kind === "exited" && outcome.code === 0) return [];
  if (outcome.kind === "not-started" && outcome.reason.endsWith("ENOENT")) {
    return ["O programa `bwrap` não foi encontrado. Instale o pacote `bubblewrap`."];
  }
  if (outcome.kind === "timed-out") throw new Error(`${bwrap} did not answer`);
  const error = errorOf(outcome);
  const advice = ofNamespaces.test(error)
    ? " Libere os namespaces de usuário. No Ubuntu, eles são bloqueados por `kernel.apparmor_restrict_unprivileged_userns`."
    : "";
  return [`O \`bwrap\` não consegue isolar processos nesta máquina: ${error}.${advice}`];
}
