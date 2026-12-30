import type { SandboxProvider } from "@factory/administration/api/sandbox-providers";
import type { Problem } from "@factory/administration/api/types";

/** They say where what was created is. With another one it could not be reached any more, and would go on running. */
const placeFields = ["type", "project", "region"] as const;

/** What the candidate takes away from under what is alive. `aliveIn`: by the name of the provider, how the team reads each one. */
export function incompatibilities(
  candidate: readonly SandboxProvider[],
  current: readonly SandboxProvider[],
  aliveIn: (provider: string) => readonly string[],
): readonly Problem[] {
  return current.flatMap((provider) => {
    const { name } = provider;
    const affected = aliveIn(name);
    if (affected.length === 0) return [];
    const problem = (change: string, path: string | null): Problem => ({
      code: "sandbox-provider-in-use",
      path,
      line: null,
      message: `O Provedor \`${name}\` ainda tem Sandbox ou Vaga em uso, e não pode ${change}.`,
      fix: "Declare a capacidade 0 nele e mantenha a soma em outro, ou espere, e repita depois do fim da Sandbox.",
      affected,
    });
    const index = candidate.findIndex((other) => other.name === name);
    const next = candidate[index];
    if (next === undefined) return [problem("sair", null)];
    return placeFields
      .filter((field) => next[field] !== provider[field])
      .map((field) => problem(`mudar de \`${field}\``, `sandboxProviders[${index}].${field}`));
  });
}
