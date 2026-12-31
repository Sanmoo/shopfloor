import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { callGithub } from "../../github-api.ts";
import { owner } from "../../github-cli.ts";
import { patience, type Ran, run } from "../../program.ts";
import { nobody } from "../../samples.ts";
import { createToken } from "../github-app.ts";
import { clean, protect, protectTokensOf } from "./samples.ts";

/** A sample of the API. */
export interface Reply {
  readonly request: { readonly method: string; readonly path: string; readonly body?: object };
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
}

/** A sample of `git push`. */
export type Push = Ran & { readonly args: readonly string[] };

export async function call(
  credential: string,
  method: string,
  path: string,
  body?: object,
): Promise<Reply> {
  const answer = await callGithub(credential, path, method, body);
  protectTokensOf(answer.body);
  return {
    request: { method, path, ...(body !== undefined && { body }) },
    status: answer.status,
    headers: Object.fromEntries(
      [...answer.headers].filter(([name]) => /^(link|retry-after|x-ratelimit-.*)$/.test(name)),
    ),
    body: answer.body ?? null,
  };
}

/** What a call that has to work brings. */
export async function bodyOf<Body>(asked: Promise<Reply>): Promise<Body> {
  const { request, status, body } = await asked;
  if (status >= 300)
    throw new Error(
      clean(`${request.method} ${request.path} respondeu ${status}: ${JSON.stringify(body)}`),
    );
  return body as Body;
}

type Permissions = Readonly<Record<string, string>>;

/** The App of the acceptance. Each call signs again: a person may take longer than the signature lasts. */
export function appWith(id: string, privateKey: string) {
  protect(privateKey.trim());
  const asApp = <Body>(method: string, path: string, body?: object): Promise<Body> =>
    bodyOf<Body>(call(protect(createToken(id, privateKey)), method, path, body));
  const installation = async () => {
    const [found] = await asApp<readonly { id: number; permissions: Permissions }[]>(
      "GET",
      "/app/installations",
    );
    if (found === undefined) throw new Error("o App não está instalado");
    return found;
  };
  return {
    slug: async () => (await asApp<{ slug: string }>("GET", "/app")).slug,
    /** A new one, with what the installation can do now, or with less. */
    token: async (less?: {
      readonly permissions?: Permissions;
      readonly repositories?: readonly string[];
    }) =>
      (
        await asApp<{ token: string }>(
          "POST",
          `/app/installations/${(await installation()).id}/access_tokens`,
          less,
        )
      ).token,
    /** `asked` is what the App wants, and `granted` what the person accepted in the installation. */
    permissions: async () => ({
      asked: (await asApp<{ permissions: Permissions }>("GET", "/app")).permissions,
      granted: (await installation()).permissions,
    }),
  };
}

export type App = ReturnType<typeof appWith>;

/** A new repository, in a folder of its own. Nothing of the machine changes what `git` does there. */
export async function createRepository(folder: string) {
  const runGit = (args: readonly string[], credential?: string): Promise<Ran> =>
    run("git", args, {
      cwd: folder,
      timeout: patience,
      env: {
        PATH: process.env["PATH"],
        HOME: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_TERMINAL_PROMPT: "0",
        GIT_AUTHOR_NAME: "Provas",
        GIT_AUTHOR_EMAIL: nobody,
        GIT_COMMITTER_NAME: "Provas",
        GIT_COMMITTER_EMAIL: nobody,
        ...(credential !== undefined && {
          GIT_CONFIG_COUNT: "1",
          GIT_CONFIG_KEY_0: "http.https://github.com/.extraHeader",
          GIT_CONFIG_VALUE_0: `Authorization: Basic ${protect(basic(credential))}`,
        }),
      },
    });
  const git = async (args: readonly string[], credential?: string): Promise<string> => {
    const { code, stdout, stderr } = await runGit(args, credential);
    if (code !== 0) throw new Error(clean(`\`git ${args.join(" ")}\` falhou: ${stderr.trim()}`));
    return stdout.trim();
  };
  /** Over `parent`, or the first one of all. */
  const commit = async (
    parent: string | undefined,
    file: string,
    content: string,
  ): Promise<string> => {
    if (parent !== undefined) await git(["checkout", "--quiet", "--detach", "--force", parent]);
    mkdirSync(dirname(join(folder, file)), { recursive: true });
    writeFileSync(join(folder, file), content);
    await git(["add", "--force", file]);
    await git(["commit", "--quiet", "--message", "Prova"]);
    return git(["rev-parse", "HEAD"]);
  };
  await git(["init", "--quiet"]);
  return {
    git,
    runGit,
    commit,
    /** Brings the `main` of each repository. Creates it in an empty one, where the first branch would become it. */
    prepare: async (repositories: readonly string[], person: string): Promise<void> => {
      const first = await commit(undefined, "README.md", "Repositório de provas do shopfloor.\n");
      for (const repository of repositories) {
        const address = addressOf(repository);
        if ((await git(["ls-remote", address, "refs/heads/main"], person)) === "")
          await git(["push", "--quiet", address, `${first}:refs/heads/main`], person);
        await git(["fetch", "--quiet", address, `refs/heads/main:${mainOf(repository)}`], person);
      }
    },
  };
}

/** The local copy of `main`. */
export const mainOf = (repository: string): string => `refs/mains/${repository}`;

export type LocalRepository = Awaited<ReturnType<typeof createRepository>>;

export type Git = LocalRepository["git"];

const basic = (credential: string): string =>
  Buffer.from(`x-access-token:${credential}`).toString("base64");

export const addressOf = (repository: string): string =>
  `https://github.com/${owner}/${repository}.git`;
