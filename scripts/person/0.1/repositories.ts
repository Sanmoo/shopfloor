import { gh, owner } from "../github-cli.ts";
import type { Part } from "../run-parts.ts";
import type { Terminal } from "../terminal.ts";

type Visibility = "PUBLIC" | "PRIVATE";

/** The only repositories that the App and the person token of the acceptance may reach. */
export const acceptanceRepositories: Readonly<Record<string, Visibility>> = {
  "shopfloor-acceptance": "PUBLIC",
  "shopfloor-acceptance-definition": "PRIVATE",
  "shopfloor-proofs": "PRIVATE",
};

export const repositoryNames = Object.keys(acceptanceRepositories);

export async function accountRepositories(): Promise<ReadonlyMap<string, Visibility>> {
  const listed = JSON.parse(
    await gh(["repo", "list", owner, "--json", "name,visibility", "--limit", "1000"]),
  ) as readonly { name: string; visibility: Visibility }[];
  return new Map(listed.map(({ name, visibility }) => [name, visibility]));
}

export async function missingRepositories(): Promise<readonly string[]> {
  const existing = await accountRepositories();
  return repositoryNames
    .filter((name) => !existing.has(name))
    .map((name) => `o repositório ${owner}/${name}`);
}

export function repositories(terminal: Terminal): Part {
  return {
    name: "Repositórios",
    writes: [],
    missing: () => Promise.resolve([]),
    isDone: async () => {
      const existing = await accountRepositories();
      return repositoryNames.every((name) => existing.get(name) === acceptanceRepositories[name]);
    },
    run: async () => {
      const existing = await accountRepositories();
      for (const [name, visibility] of Object.entries(acceptanceRepositories)) {
        const found = existing.get(name);
        if (found === undefined) {
          await gh(["repo", "create", `${owner}/${name}`, `--${visibility.toLowerCase()}`]);
          terminal.say(`Criado: ${owner}/${name}.`);
        } else if (found !== visibility) {
          const wanted = visibility === "PUBLIC" ? "público" : "privado";
          throw new Error(`${owner}/${name} já existe e não é ${wanted}: acerte no GitHub`);
        }
      }
    },
  };
}
