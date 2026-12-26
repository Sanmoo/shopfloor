import { createPrivateKey, sign } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { isDeepStrictEqual } from "node:util";
import { callGithub } from "../github-api.ts";
import { owner } from "../github-cli.ts";
import type { Fetch } from "../request.ts";
import type { Part } from "../run-parts.ts";
import { areStored, store } from "../secret-store.ts";
import type { Terminal } from "../terminal.ts";
import { missingRepositories, repositoryNames } from "./repositories.ts";

type Permissions = Readonly<Record<string, string>>;

const writes = ["ACCEPTANCE_APP_ID", "ACCEPTANCE_APP_PRIVATE_KEY"];

/** No `workflows`: an agent of the acceptance must not change what the Actions run. */
const permissions: Permissions = {
  metadata: "read",
  contents: "write",
  issues: "write",
  pull_requests: "write",
};

const registrationPage = `https://github.com/settings/apps/new?${new URLSearchParams({
  name: `shopfloor-acceptance-${owner.toLowerCase()}`,
  url: `https://github.com/${owner}/shopfloor`,
  public: "false",
  webhook_active: "false",
  ...permissions,
}).toString()}`;

const registration = `
Se o App já existe, não crie outro: abra-o em Settings > Developer settings > GitHub Apps > Edit e siga do passo 3.
1. A página já vem preenchida. Confira: em «Webhook», «Active» desmarcado; em «Permissions», Contents, Issues e Pull
   requests em «Read & write», Metadata em «Read-only» e nenhuma outra, muito menos Workflows; no fim, «Only on this
   account». O nome tem de ser único no GitHub: se for recusado, mude-o.
2. Clique em «Create GitHub App».
3. Na página do App, copie o App ID. É o número, e não o Client ID.
4. No menu da esquerda, Credentials > Key pairs > «New key». O navegador baixa um arquivo .pem.
Não confirmado na documentação: onde o App ID aparece nessa página. Ela só diz que ele está lá.`;

const installing = `
Agora instale o App:
1. Settings > Developer settings > GitHub Apps > «Edit», ao lado do App, > «Install App».
2. Clique em «Install» ao lado da conta ${owner}.
3. Marque «Only select repositories» e escolha só estes: ${repositoryNames.join(", ")}.
4. Clique em «Install».
Não confirmado na documentação: o endereço que abri. Se ele falhar, siga o caminho do passo 1.`;

export function githubApp(terminal: Terminal, fetch: Fetch, now = Date.now): Part {
  return {
    name: "GitHub App",
    writes,
    missing: missingRepositories,
    isDone: () => areStored(writes),
    run: async () => {
      terminal.open(registrationPage);
      terminal.say(registration);
      const appId = await terminal.ask("App ID");
      if (!/^\d+$/.test(appId)) throw new Error("o App ID só tem algarismos");
      const path = (await terminal.ask("Caminho do arquivo .pem baixado")).replace(/^~/, homedir());
      const privateKey = readKey(path);

      terminal.open("https://github.com/settings/apps");
      terminal.say(installing);
      await terminal.ask("Enter quando o App estiver instalado");

      await check(fetch, createToken(appId, privateKey, now()));
      await store({ ACCEPTANCE_APP_ID: appId, ACCEPTANCE_APP_PRIVATE_KEY: privateKey });
      // Before the question: the person may leave there, and nothing else will remember the file.
      terminal.say(`A chave está gravada. O arquivo ${path} ainda a tem, e precisa ser apagado.`);
      if (await terminal.confirm(`Apagar ${path}?`)) rmSync(path);
      else terminal.say(`A chave continua em ${path}: apague-a.`);
    },
  };
}

function readKey(path: string): string {
  let content: string;
  try {
    content = readFileSync(path, "utf8");
  } catch (error) {
    throw new Error(`não consegui ler ${path}: ${codeOf(error)}`);
  }
  try {
    createPrivateKey(content);
  } catch (error) {
    throw new Error(`${path} não é uma chave privada que eu consiga abrir: ${codeOf(error)}`);
  }
  return content;
}

/** Only the code: a message could bring a piece of the key with it. */
function codeOf(error: unknown): string {
  return error instanceof Error && "code" in error ? String(error.code) : "erro sem código";
}

/** The JWT with which an App identifies itself, valid for less than the ten minutes that GitHub takes. */
function createToken(appId: string, privateKey: string, milliseconds: number): string {
  const encode = (value: object): string =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(milliseconds / 1000);
  const content = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iss: appId, iat: now - 60, exp: now + 300 })}`;
  const signature = sign("RSA-SHA256", Buffer.from(content), privateKey);
  return `${content}.${signature.toString("base64url")}`;
}

/** Refuses an App that can do or reach anything besides what the acceptance needs. */
async function check(fetch: Fetch, appToken: string): Promise<void> {
  const call = async (
    credential: string,
    path: string,
    method: "GET" | "POST" = "GET",
  ): Promise<unknown> => {
    const { status, body } = await callGithub(fetch, credential, path, method);
    if (status >= 300 || body === undefined)
      throw new Error(`${method} ${path} respondeu ${status}, e nada foi gravado`);
    return body;
  };

  const app = (await call(appToken, "/app")) as { permissions: Permissions };
  checkPermissions("do App", app.permissions);

  const installations = (await call(appToken, "/app/installations")) as readonly {
    id: number;
    repository_selection: string;
    permissions: Permissions;
  }[];
  const [installation] = installations;
  if (installation === undefined || installations.length > 1)
    throw new Error(`o App tem ${installations.length} instalações, e devia ter uma`);
  // The installation keeps the old permissions until the person accepts the new ones.
  checkPermissions("da instalação", installation.permissions);
  if (installation.repository_selection !== "selected")
    throw new Error("o App está instalado em todos os repositórios da conta");

  const { token } = (await call(
    appToken,
    `/app/installations/${installation.id}/access_tokens`,
    "POST",
  )) as { token: string };
  const { repositories } = (await call(token, "/installation/repositories?per_page=100")) as {
    repositories: readonly { full_name: string }[];
  };
  const reached = repositories.map((repository) => repository.full_name).sort();
  const expected = repositoryNames.map((name) => `${owner}/${name}`).sort();
  if (!isDeepStrictEqual(reached, expected))
    throw new Error(
      `a instalação alcança ${reached.join(", ") || "nenhum repositório"}, e devia alcançar exatamente ${expected.join(", ")}`,
    );
}

function checkPermissions(whose: string, found: Permissions): void {
  if (isDeepStrictEqual(found, permissions)) return;
  const list = (value: Permissions): string =>
    Object.entries(value)
      .map(([name, level]) => `${name}: ${level}`)
      .sort()
      .join(", ");
  throw new Error(
    `as permissões ${whose} são ${list(found)}, e deviam ser exatamente ${list(permissions)}`,
  );
}
