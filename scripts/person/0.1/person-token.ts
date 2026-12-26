import { callGithub } from "../github-api.ts";
import { owner } from "../github-cli.ts";
import type { Fetch } from "../request.ts";
import type { Part } from "../run-parts.ts";
import { areStored, store } from "../secret-store.ts";
import type { Terminal } from "../terminal.ts";
import {
  acceptanceRepositories,
  accountRepositories,
  missingRepositories,
  repositoryNames,
} from "./repositories.ts";

const writes = ["ACCEPTANCE_PERSON_TOKEN"];

const creationPage = `https://github.com/settings/personal-access-tokens/new?${new URLSearchParams({
  name: "shopfloor-acceptance",
  target_name: owner,
  expires_in: "365",
  contents: "write",
  issues: "write",
  pull_requests: "write",
}).toString()}`;

const instructions = `
1. A página já vem preenchida. Confira: «Resource owner» é ${owner}; a validade é de um ano; em «Permissions»,
   Contents, Issues e Pull requests com escrita, e nenhuma outra além de Metadata, que o GitHub acrescenta.
2. Em «Repository access», marque «Only select repositories» e escolha só estes: ${repositoryNames.join(", ")}.
   Isto a página não preenche.
3. Clique em «Generate token» e copie o token. Anote o mês em que ele vence.
O roteiro confere o alcance do token, mas não o nível das permissões nem a validade: confira-os na página.`;

export function personToken(terminal: Terminal, fetch: Fetch): Part {
  return {
    name: "Token de pessoa",
    writes,
    missing: missingRepositories,
    isDone: () => areStored(writes),
    run: async () => {
      terminal.open(creationPage);
      terminal.say(instructions);
      const token = await terminal.askSecret("Cole o token, que começa com github_pat_");
      if (!token.startsWith("github_pat_"))
        throw new Error("não é um token restrito: ele começa com github_pat_");
      await checkReach(terminal, fetch, token);
      await store({ ACCEPTANCE_PERSON_TOKEN: token });
    },
  };
}

/** Only private repositories prove anything: every token reads the public ones. */
async function checkReach(terminal: Terminal, fetch: Fetch, token: string): Promise<void> {
  const read = async (name: string): Promise<number> =>
    (await callGithub(fetch, token, `/repos/${owner}/${name}`)).status;

  for (const name of repositoryNames.filter((each) => acceptanceRepositories[each] === "PRIVATE")) {
    const status = await read(name);
    if (status !== 200)
      throw new Error(
        `o token não lê ${name}: o GitHub respondeu ${status}, e ele não foi gravado`,
      );
  }

  const other = [...(await accountRepositories())].find(
    ([name, visibility]) => visibility === "PRIVATE" && !(name in acceptanceRepositories),
  )?.[0];
  if (other === undefined) {
    terminal.say(
      "O `gh` não mostra outro repositório privado na conta: o alcance do token não foi conferido.",
    );
    terminal.open("https://github.com/settings/personal-access-tokens");
    terminal.say(
      "Não confirmado na documentação: o endereço que abri. Se ele falhar, vá a Settings > Developer settings > Personal access tokens > Fine-grained tokens.",
    );
    await terminal.ask(
      "Abra o token nessa página, confira que ele só alcança os três repositórios e tecle Enter para gravar (Ctrl+C desiste)",
    );
    return;
  }
  const status = await read(other);
  if (status !== 404)
    throw new Error(
      `em ${other}, que o token não devia alcançar, o GitHub respondeu ${status}, e não 404: ele não foi gravado`,
    );
}
