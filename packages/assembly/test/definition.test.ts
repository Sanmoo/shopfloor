import { generateKeyPairSync } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";
import { runGit } from "@factory/shared/command";
import { assert, expect, test, vi } from "vitest";
import { example, installationFor, onlyPrograms } from "./installation.ts";
import { installedFor } from "./installed.ts";

/** A Definition that the Release accepts, without any warning. */
const files = {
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
async function repositoryIn(root: string) {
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
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(repository, path)), { recursive: true });
    await writeFile(join(repository, path), content);
  }
  await git("init", "--quiet", "--initial-branch=main");
  await git("add", ".");
  await git("commit", "--quiet", "--message=one");
  const commit = await git("rev-parse", "HEAD");
  const config = example.replace("acme/factory-definition", repository);
  await writeFile(join(root, "config.yaml"), config);
  return { commit, version: `${repository}@${commit}` };
}

type Installed = Awaited<ReturnType<typeof installedFor>>;
/** From the process of the test: to open one of its own for each line is most of the time of a test. */
const saidIn =
  ({ line }: Installed) =>
  async (typed: string) => {
    const { code, out } = (await line(typed)) as { code: number; out: string };
    return { code, out };
  };

const { username } = userInfo();
const first = "É a primeira Definição desta Instalação.\n";
const canApply = (commit: string) =>
  `O commit ${commit} pode ser aplicado.\n\n${first}\nPara aplicar: \`factory definition apply ${commit}\`.\n`;
const applied = (version: string) => `Aplicada a Definição ${version}. Antes: nenhuma.\n\n${first}`;

test("without a Controller, from the first Configuration to the applied Definition", async (t) => {
  const installed = await installedFor(t);
  const { root, run } = installed;
  const { commit, version } = await repositoryIn(root);
  const said = saidIn(installed);
  expect(await said("factory config apply")).toMatchObject({ code: 0 });
  expect(await said("factory definition check")).toEqual({ code: 0, out: canApply(commit) });
  const apply = `factory definition apply ${commit}`;
  expect(await run(apply).ended()).toMatchObject({ code: 0, out: applied(version) });
  const shown = await said("factory definition");
  expect(shown).toMatchObject({ code: 0, out: expect.stringMatching(/parado/) as string });
  expect(shown.out).toContain(`${version}\n`);
  const history = await run("factory definition --history --limit 1").ended();
  expect(history).toMatchObject({ code: 0, out: expect.stringContaining(username) as string });
});

test("with a Controller, and the next one has the same Definition", async (t) => {
  const installed = await installedFor(t);
  const { root, run } = installed;
  const { commit, version } = await repositoryIn(root);
  const controller = run("factory run");
  await controller.hasSaid("controller-started");
  const said = saidIn(installed);
  expect(await said("factory config apply")).toMatchObject({ code: 0 });
  expect(await said("factory definition check")).toEqual({ code: 0, out: canApply(commit) });
  const apply = `factory definition apply ${commit}`;
  expect(await said(apply)).toEqual({ code: 0, out: applied(version) });
  const views = ["factory definition", "factory definition --history"];
  const [shown, history] = await Promise.all(views.map(said));
  for (const view of [shown, history]) {
    expect(view).toMatchObject({ code: 0, out: expect.stringContaining(version) as string });
  }
  controller.send("SIGTERM");
  expect(await controller.ended()).toMatchObject({ code: 0 });

  await run("factory run").hasSaid("controller-started");
  expect(await said("factory definition")).toEqual(shown);
});

test("the Configuration cannot take a credential of the applied Definition", async (t) => {
  const { root, line } = await installationFor(t);
  const { commit } = await repositoryIn(root);
  const config = join(root, "config.yaml");
  expect(await line("factory config apply")).toMatchObject({ code: 0 });
  expect(await line(`factory definition apply ${commit}`)).toMatchObject({ code: 0 });
  await writeFile(config, (await readFile(config, "utf8")).replace("lizard-key", "claude-login"));
  expect(await line("factory config check")).toMatchObject({
    code: 2,
    out: expect.stringContaining(`@${commit}\` cita \`claude-login\``) as string,
  });
});

test("GitHub is asked with the App of the Configuration, and without its key nothing leaves the machine", async (t) => {
  const { root, line } = await installationFor(t);
  expect(await line("factory config apply")).toMatchObject({ code: 0 });
  // The two ways to the network: `fetch`, and a `git`, which this machine does not have.
  const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.reject(new Error("no network")));
  vi.stubGlobal("fetch", fetch);
  t.onTestFinished(() => void vi.unstubAllGlobals());
  await onlyPrograms(t, { flock: "" });

  const problem =
    "A chave do GitHub App não pode ser lida: o arquivo não existe. Corrija `credentials/github-app.pem`.";
  expect(await line("factory definition check")).toMatchObject({
    code: 3,
    out: expect.stringContaining(problem) as string,
  });
  expect(fetch).not.toHaveBeenCalled();

  // With it, the same line asks: this is the way that it would leave by.
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  await mkdir(join(root, "credentials"));
  await writeFile(join(root, "credentials/github-app.pem"), privateKey, { mode: 0o600 });
  const { out, ...ended } = (await line("factory definition check")) as { out: string };
  expect(ended).toMatchObject({ code: 3 });
  expect(out).toContain("O GitHub não emitiu o token de acesso: a conexão caiu.");
  expect(out).not.toContain("A Factory tenta de novo.");
  expect(fetch).toHaveBeenCalledOnce();
});

test("without the database of Definition, nothing starts nor acts, and the rest can be read", async (t) => {
  const { root, line, live, logged } = await installationFor(t);
  expect(await line("factory config apply")).toMatchObject({ code: 0 });
  await rm(join(root, "records/definition/records.db"));

  const reason = "O banco `records/definition/records.db` não abre: o arquivo não existe.";
  const guide = "Siga «Registro estragado», no guia de instalação.";
  expect(await live()).toBe(2);
  expect(logged().at(-1)).toMatchObject({ code: "start-refused", reasons: [`${reason} ${guide}`] });
  expect(await line("factory definition check")).toMatchObject({
    code: 2,
    out: "",
    err: `${reason} Nada foi feito. ${guide} As leituras continuam, sem esta parte.\n`,
  });
  const status = (await line("factory status")) as { code: number; out: string };
  expect(status.code).toBe(3);
  expect(status.out).toContain("\nAtenção: Definição: indisponível agora.");
  expect(status.out).toMatch(/\nConfiguração +revisão 1\n$/);
});
