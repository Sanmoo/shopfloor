import { generateKeyPairSync } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { runGit } from "@factory/shared/command";
import { assert, vi } from "vitest";
import { send } from "./github.ts";
import { example } from "./installation.ts";

const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
/** The one of the App, in the place that `config.yaml` says. */
export async function writeKey(root: string) {
  await mkdir(join(root, "credentials"), { recursive: true });
  await writeFile(join(root, "credentials/github-app.pem"), privateKey, { mode: 0o600 });
}

/** A Definition that the Release accepts, without any warning. The environment of the target is here: the one of a target comes by `git`, from GitHub. */
export const files = {
  "factory.yaml": `version: 1
profiles:
  sonnet: { harness: pi, provider: claude-bridge, model: claude-sonnet-5-6, reasoning: high, credential: claude-login }
targets:
  shop: { repository: acme/shop, base: main, implementation: standard, environment: { from: definition, name: node } }
sources:
  issues: { tracker: github, target: shop, admissionLabel: ready-for-agent }
`,
  "agents/builder.yaml": `description: Implementa o Ticket.
models: [sonnet]
tools: [read, bash, edit, write]
`,
  "processes/standard.yaml": `description: Uma atividade.
limits:
  total: { minutes: 180, costUsd: 20 }
  activity: { attempts: 3, minutes: 90, costUsd: 12 }
entries:
  implement:
    - activity: build
      agent: builder
      prompt: prompts/build.md
      sandbox: heavy
      modifiesChange: true
      result:
        title: { type: text, maxLength: 256 }
        body: { type: text, maxLength: 20000 }
    - publish: pull-request
      title: build.result.title
      body: build.result.body
    - end: published
      outcome: complete
`,
  "prompts/build.md": "Implemente o Ticket.\n",
  "environments/node/Dockerfile": "FROM debian:13\n",
};

const model = join(import.meta.dirname, "../../../model-definition");
/** The Definition that goes in the Release, by the path of each file. Its example target is `acme/app`. */
export async function modelDefinition(): Promise<Record<string, string>> {
  const entries = await readdir(model, { recursive: true, withFileTypes: true });
  const paths = entries.filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
  const read = async (path: string) => [relative(model, path), await readFile(path, "utf8")];
  return Object.fromEntries(await Promise.all(paths.map(read)));
}

/** The team's repository, in the place that `config.yaml` says, and GitHub, which has the targets. */
export async function repositoryIn(root: string, content: Record<string, string> = files) {
  vi.stubGlobal("fetch", send);
  await writeKey(root);
  const repository = join(root, "definition");
  const git = async (...args: string[]) => {
    const person = { GIT_AUTHOR_NAME: "Ana", GIT_AUTHOR_EMAIL: "ana@example.invalid" };
    const outcome = await runGit({
      args,
      cwd: repository,
      env: { ...person, GIT_COMMITTER_NAME: "Ana", GIT_COMMITTER_EMAIL: "ana@example.invalid" },
      timeoutSeconds: 10,
      maxOutputBytes: 10_000,
    });
    assert(outcome.kind === "exited" && outcome.code === 0, JSON.stringify(outcome));
    return Buffer.from(outcome.stdout).toString().trim();
  };
  for (const [path, text] of Object.entries(content)) {
    await mkdir(dirname(join(repository, path)), { recursive: true });
    await writeFile(join(repository, path), text);
  }
  await git("init", "--quiet", "--initial-branch=main");
  await git("add", ".");
  await git("commit", "--quiet", "--message=one");
  const commit = await git("rev-parse", "HEAD");
  const config = example.replace("acme/factory-definition", repository);
  await writeFile(join(root, "config.yaml"), config);
  return { commit, version: `${repository}@${commit}`, git };
}
