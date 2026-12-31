import { join } from "node:path";
import { filesIn } from "./files.ts";
import { fullNameOf, openRepository, replaceMain } from "./github.ts";
import { factory, release, tryFactory } from "./installation.ts";
import { installation } from "./machine.ts";
import { Failure } from "./report.ts";
import { waitFor } from "./wait.ts";

/** By the path from the root of the Definition. */
export type DefinitionFiles = Map<string, string>;

/** Fails when the text is not there exactly once: the Definition of the Release has changed, and the script has not. */
export function change(files: DefinitionFiles, path: string, from: string, to: string): void {
  const parts = (files.get(path) ?? "").split(from);
  if (parts.length !== 2)
    throw new Failure(`em ${path}, da Definição modelo, \`${from}\` não aparece uma vez só`);
  files.set(path, parts.join(to));
}

/**
 * Sends the Definition of the installed Release, with the target of the acceptance and a limit of 30 minutes and US$ 5
 * for each Work, and with what the scenario changes. Returns the commit.
 */
export async function sendDefinition(
  token: string,
  ofScenario: (files: DefinitionFiles) => void = () => undefined,
): Promise<string> {
  const files = await filesIn(join(installation, "releases", release, "model-definition"));
  const target = fullNameOf("shopfloor-acceptance");
  change(files, "factory.yaml", "repository: acme/app", `repository: ${target}`);
  const process = "processes/standard.yaml";
  change(files, process, "{ minutes: 480, costUsd: 40 }", "{ minutes: 30, costUsd: 5 }");
  change(files, process, "minutes: 240, costUsd: 25 }", "minutes: 30, costUsd: 5 }");
  ofScenario(files);
  return replaceMain(await openRepository("shopfloor-acceptance-definition", token), files);
}

/** Checks and applies a commit that was just sent. */
export async function applyDefinition(commit: string): Promise<void> {
  await waitFor("a Factory ler a Definição enviada", 120, async () => {
    const { code, stdout, stderr } = await tryFactory("definition", "check");
    const isOurs = stdout.includes(commit) || stderr.includes(commit);
    if (isOurs && code === 0) return { found: undefined };
    if (isOurs && code === 2) throw new Failure("a Factory recusou a Definição enviada");
    return { seen: `código ${code}\n${stdout}${stderr}` };
  });
  await factory("definition", "apply", commit);
}
