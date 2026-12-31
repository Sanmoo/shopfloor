import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { runGit } from "@factory/shared/command";
import { assert } from "vitest";
import { example } from "./installation.ts";

/** A Definition that the Release accepts, without any warning. */
export const files = {
  "factory.yaml": `version: 1
profiles:
  sonnet: { harness: pi, provider: claude-bridge, model: claude-sonnet-5-6, reasoning: high, credential: claude-login }
targets:
  shop: { repository: acme/shop, base: main, implementation: standard, environment: { from: target } }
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
};

/** The team's repository, in the place that `config.yaml` says. */
export async function repositoryIn(root: string, content: Record<string, string> = files) {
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
  return { commit, version: `${repository}@${commit}` };
}
