import { mkdir, readFile, writeFile } from "node:fs/promises";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";
import { runGit } from "@factory/shared/command";
import { scenarios } from "@factory/shared/scenarios";
import { assert, beforeAll, expect, type TestContext } from "vitest";
import { example } from "./installation.ts";
import { fasterBy, installedFor, keepCompiled } from "./installed.ts";

beforeAll(keepCompiled);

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
async function repositoryIn(root: string, content: Record<string, string> = files) {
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

async function begin(t: TestContext) {
  const installed = await installedFor(t);
  return {
    ...installed,
    t,
    source: { commit: "", version: "" },
    /** The first one, in a process of its own. */
    controller: undefined as ReturnType<typeof installed.run> | undefined,
    /** What each line answered, with the names of the scenario in the place of the real ones. */
    answers: [] as { typed: string; code: number | null; out: string }[],
  };
}
type World = Awaited<ReturnType<typeof begin>>;

/** From the process of the test: to open one of its own for each line is most of the time of a test. */
async function type(world: World, typed: string) {
  const { source, controller } = world;
  const line = typed.replace("c1", source.commit);
  // One line in a process of its own is enough to prove who signs there: the user of the machine.
  const isAlone = typed.startsWith("factory definition apply") && !controller;
  const said = isAlone ? await world.run(line).ended() : await world.line(line);
  const { code, out } = said as { code: number | null; out: string };
  const shown = out.replaceAll(source.version, "repositório@c1").replaceAll(source.commit, "c1");
  world.answers.push({ typed, code, out: shown });
}

/** Each line, and each column of it, without what aligns them. */
const partsOf = (out: string) =>
  out.split("\n").flatMap((line) => [line.replaceAll(/ +/g, " "), ...line.split(/ {2,}/)]);

function expectParts({ answers }: World, code: number, rows: string[][]) {
  const last = answers.at(-1)!;
  expect(last).toMatchObject({ code });
  expect(partsOf(last.out)).toEqual(expect.arrayContaining(rows.flat()));
}

scenarios(import.meta.filename, begin, {
  "que o `config.yaml` aponta para o repositório da Definição, que tem o commit c1": async (
    world,
  ) => {
    world.source = await repositoryIn(world.root);
  },
  "que o `config.yaml` aponta para o repositório da Definição, em que o alvo só permite mandar dados para {code}":
    async (world, destination) => {
      const target = "environment: { from: target }";
      const forbidding = `${target}, allowedDestinations: [${destination}]`;
      const factory = files["factory.yaml"].replace(target, forbidding);
      world.source = await repositoryIn(world.root, { ...files, "factory.yaml": factory });
    },
  "que o Controlador partiu": async (world) => {
    world.controller = world.run("factory run", { before: fasterBy(10) });
    await world.controller.hasSaid("controller-started");
  },
  "que a Configuração e a Definição, que cita a credencial {code}, estão aplicadas": async (
    { line, source },
    reference,
  ) => {
    expect(files["factory.yaml"]).toContain(`credential: ${reference} `);
    expect(await line("factory config apply")).toMatchObject({ code: 0 });
    expect(await line(`factory definition apply ${source.commit}`)).toMatchObject({ code: 0 });
  },

  "o time digita {code}": type,
  "o time troca a chave do Provedor de Sandbox, no `config.yaml`, de {code} para {code}": async (
    { root },
    from,
    to,
  ) => {
    const config = join(root, "config.yaml");
    await writeFile(config, (await readFile(config, "utf8")).replace(from, to));
  },
  "o Controlador é parado": ({ controller }) => {
    controller!.send("SIGTERM");
  },
  "outro Controlador parte": async ({ start, t }) => {
    const { code, started, stop } = start();
    t.onTestFinished(async () => {
      await stop();
      await code;
    });
    await started();
  },

  "a resposta é:": ({ answers }, rows) => {
    // A blank line between each two.
    expect(answers.at(-1)).toMatchObject({ code: 0, out: `${rows.flat().join("\n\n")}\n` });
  },
  "a resposta traz:": (world, rows) => expectParts(world, 0, rows),
  "a Configuração é recusada, e a resposta traz:": (world, rows) => expectParts(world, 2, rows),
  "a Definição é recusada, e a resposta traz:": (world, rows) => expectParts(world, 2, rows),
  "o histórico mostra c1, aplicado por quem digitou a linha": (world) => {
    const author = world.controller ? "ops" : userInfo().username;
    const last = world.answers.at(-1)!;
    expect(last).toMatchObject({ code: 0 });
    const line = expect.stringContaining(`1 repositório@c1 — 1 ${author} `) as string;
    expect(partsOf(last.out)).toContainEqual(line);
  },
  "ele sai por uma parada segura": async ({ controller }) => {
    expect(await controller!.ended()).toMatchObject({ code: 0 });
  },
  "a resposta é igual à que o primeiro Controlador deu": ({ answers }) => {
    const [first, second] = answers.filter(({ typed }) => typed === answers.at(-1)!.typed);
    expect(second).toEqual(first);
  },
});
