import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Clock } from "@factory/shared/clock";
import { constructionFilesFrom } from "../../src/adapters/construction-files.ts";
import { tar, type TarEntry } from "../../src/adapters/tar.ts";
import type { Outputs, SandboxLink, Unreachable } from "../../src/application/sandbox-link.ts";
import type { SandboxProvider } from "../../src/application/sandbox-provider.ts";
import type { Account, Machine } from "./account.ts";

/** What was seen contradicts the spec. Any other error proves nothing. */
export class Refuted extends Error {}

export type Step = {
  readonly name: string;
  /** What to add to «passou». Throws when it does not pass. */
  run(): Promise<string>;
};

const mebibyte = 1024 * 1024;
const fileBytes = 40 * mebibyte;
const manyFiles = 5000;
const base = "debian:trixie-slim";
/** What the environment contract asks for, and nothing else. */
const soundDockerfile = `FROM ${base}
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*
`;
/** The shell calculates what it writes: the construction also shows the step itself, which must not pass for it. */
const brokenDockerfile = `FROM ${base}
RUN echo "saida-$((40 + 2))"; echo "erro-$((50 + 1))" >&2; exit 3
`;

/** What only the adapter, or Lizard, gets wrong. The rest may be the network, the key or the plan. */
const contradiction =
  /an answer out of form|an unknown state|status: (400|404|405|409|422)\b|Lizard cut the command|the program ended with|the content changed on the way|the piece has/;

const failureOf = (what: string, reason: string): Error =>
  new (contradiction.test(reason) ? Refuted : Error)(`${what}: ${reason}`);

/** What the program answered. By contract, its link only throws for a defect, or for a failure of this machine. */
async function answerOf<Answer extends { readonly kind: string }>(
  asked: Promise<Answer>,
): Promise<Exclude<Answer, Unreachable>> {
  let answer: Answer;
  try {
    answer = await asked;
  } catch (error) {
    if (typeof (error as NodeJS.ErrnoException).code === "string") throw error;
    throw new Refuted((error as Error).message);
  }
  if (answer.kind === "unreachable")
    throw failureOf(
      "a troca com o programa não se completou",
      (answer as Extract<Answer, Unreachable>).detail,
    );
  return answer as Exclude<Answer, Unreachable>;
}

const sha256 = (content: Uint8Array) => createHash("sha256").update(content).digest("hex");
const textOf = ({ stdout, stderr }: Outputs) => Buffer.concat([stdout, stderr]).toString().trim();
/** The end of it, for the result. */
const saidBy = (ran: Outputs | object): string => {
  if ("stdout" in ran) return textOf(ran).slice(-600);
  return "detail" in ran ? String(ran.detail) : "";
};

/** The eight of the spec, in order. `measure` keeps what only informs. */
export function createSteps(deps: {
  readonly account: Account;
  readonly provider: SandboxProvider;
  readonly clock: Clock;
  /** Where the compiled program is, and where the files of the run go. */
  readonly folder: string;
  readonly program: string;
  /** Why the last call of the adapter did not conclude. */
  readonly lastFailure: () => string;
  readonly measure: (name: Measured, value: string) => void;
}): readonly Step[] {
  const { account, provider, clock, folder, program, lastFailure, measure } = deps;
  const { access } = account;
  const constructionFiles = constructionFilesFrom(program);
  let snapshot: { readonly object: string; readonly id: string } | null = null;
  let machine: Machine | null = null;

  const secondsSince = (begin: number) => (clock.elapsed() - begin) / 1000;
  const inSeconds = (seconds: number) => `${seconds.toFixed(1).replace(".", ",")} s`;
  const elapsedSince = (begin: number) => inSeconds(secondsSince(begin));

  /** False: it did not happen in that time. */
  async function until(
    seconds: number,
    pause: number,
    isSo: () => Promise<boolean>,
    begin = clock.elapsed(),
  ): Promise<boolean> {
    for (;;) {
      if (await isSo()) return true;
      if (secondsSince(begin) > seconds) return false;
      await clock.sleep(pause * 1000);
    }
  }

  /** What fails in it changes no result. */
  async function inform(name: Measured, work: () => Promise<string>): Promise<void> {
    try {
      measure(name, await work());
    } catch (error) {
      measure(name, `não medi: ${(error as Error).message}`);
    }
  }

  const isShown = async (created: Machine) =>
    ["alive", "terminal"].includes(await account.read(created));
  const isFound = async ({ resource, instance }: Machine) => {
    const answer = await provider.find(access, resource, []);
    return answer.kind === "found" && answer.instance === instance;
  };

  /** How long until it appears, by its identity and in the search. */
  async function measureAppearance(created: Machine): Promise<void> {
    const timeOf = async (isSo: () => Promise<boolean>) =>
      (await until(60, 0.5, isSo)) ? elapsedSince(created.since) : "mais de 60 s";
    const answered = elapsedSince(created.since);
    await inform("appearance", async () => {
      const [read, found] = await Promise.all([
        timeOf(() => isShown(created)),
        timeOf(() => isFound(created)),
      ]);
      return `leitura em ${read} e busca em ${found}, com a resposta à criação em ${answered}`;
    });
  }

  /** Asks for the end, and looks 10 seconds later, as the Factory does. */
  async function end(created: Machine): Promise<string> {
    const answer = await provider.end(access, created.instance);
    if (answer === "accepted")
      await inform("ending", async () => {
        await clock.sleep(10_000);
        const seen = await account.read(created);
        return { alive: "viva", terminal: "parada", absent: "ausente", failed: "sem resposta" }[
          seen
        ];
      });
    return answer;
  }

  /** Returns when the program answers. */
  async function open(link: SandboxLink, { resource }: Machine): Promise<void> {
    const begin = clock.elapsed();
    let last = "";
    const isReady = await until(180, 2, async () => {
      const started = await link.start();
      const answer = started.kind === "started" ? await answerOf(link.hello()) : started;
      last = answer.kind === "unreachable" ? answer.detail : answer.kind;
      if (answer.kind !== "ready") return false;
      if (answer.resource !== resource)
        throw new Refuted(`\`hello\` devia trazer ${resource}, e trouxe ${answer.resource}`);
      return true;
    });
    if (!isReady)
      throw failureOf(`o programa não respondeu em ${elapsedSince(begin)}, e o último fato`, last);
  }

  /** Runs the script over that Dockerfile in a new auxiliary. Whatever happens, asks for its end. */
  async function construct<Result>(
    dockerfile: string,
    use: (
      ran: Outputs & { readonly exitCode: number },
      auxiliary: Machine,
      seconds: string,
    ) => Promise<Result>,
  ): Promise<Result> {
    const auxiliary = await account.create("construction");
    if (auxiliary === null) throw failureOf("a auxiliar não nasceu", lastFailure());
    try {
      await measureAppearance(auxiliary);
      const link = provider.link(access, auxiliary.instance, auxiliary.resource, "uploaded");
      await open(link, auxiliary);
      const from = join(folder, `${auxiliary.resource}.tar`);
      const file = { path: "Dockerfile", content: Buffer.from(dockerfile), executable: false };
      await constructionFiles.pack([file], from);
      const placed = await answerOf(link.unpack({ from, path: "/build/context", seconds: 300 }));
      if (placed.kind !== "placed") throw new Refuted(`o contexto não chegou: ${placed.detail}`);
      const begin = clock.elapsed();
      const ran = await answerOf(
        link.run({
          id: "construct",
          invocation: null,
          argv: ["sh", "-c", provider.script],
          cwd: "/",
          seconds: 1800,
          maxOutputBytes: 16 * 1024,
        }),
      );
      if (ran.kind !== "finished") throw new Refuted(`a construção acabou com \`${ran.kind}\``);
      return await use(ran, auxiliary, elapsedSince(begin));
    } finally {
      await end(auxiliary);
    }
  }

  /** The snapshot that `create` receives. `since`: when it was asked to be saved. */
  async function usable(object: string, since: number): Promise<string> {
    let last = "";
    let found: string | null = null;
    await until(600, 2, async () => {
      const answer = await provider.readObject(access, object);
      last = answer.kind === "failed" ? lastFailure() : answer.kind;
      if (answer.kind === "usable") found = answer.snapshot;
      // The Factory gives up here on one that does not appear.
      if (answer.kind === "absent" && secondsSince(since) > provider.propagationMinutes * 60)
        throw new Refuted(
          `o objeto ainda estava \`absent\` ${elapsedSince(since)} depois do pedido de salvar, e a Factory já teria desistido dele`,
        );
      return found !== null;
    });
    if (found === null) throw failureOf("o objeto não ficou pronto em 10 minutos", last);
    return found;
  }

  const inside = (): { readonly link: SandboxLink; readonly created: Machine } => {
    if (machine === null) throw new Error("não há Sandbox, pelo motivo que está no passo 3");
    const link = provider.link(access, machine.instance, machine.resource, "installed");
    return { link, created: machine };
  };

  async function accounts(): Promise<string> {
    const stranger = { ...access, key: "liz_refused" };
    const right = await provider.account(access);
    if (right === "failed") throw failureOf("a conta não respondeu", lastFailure());
    if (right !== "reached") throw new Refuted(`com a chave certa, a resposta foi \`${right}\``);
    const wrong = await provider.account(stranger);
    if (wrong === "failed") throw failureOf("a conta não respondeu", lastFailure());
    if (wrong !== "refused") throw new Refuted(`com a chave recusada, a resposta foi \`${wrong}\``);
    await inform("other-project", async () => {
      const other = { ...access, project: randomUUID() };
      const answer = await provider.find(other, randomUUID(), []);
      if (answer.kind === "failed") return `erro, e a Factory não conclui nada: ${lastFailure()}`;
      return "uma lista vazia, com 200: a Factory concluiria que a Sandbox não existe";
    });
    return "";
  }

  async function construction(): Promise<string> {
    const constructed = await construct(soundDockerfile, async (ran, auxiliary, seconds) => {
      if (ran.exitCode !== 0)
        throw new Error(`a construção saiu com ${ran.exitCode}: ${saidBy(ran)}`);
      const begin = clock.elapsed();
      const object = await account.save(auxiliary);
      if (object === null) throw failureOf("o objeto não foi salvo", lastFailure());
      snapshot = { object, id: await usable(object, begin) };
      return `construir levou ${seconds}, e o objeto ficou pronto ${elapsedSince(begin)} depois`;
    });
    const refused = await construct(brokenDockerfile, async (ran) => {
      const output = textOf(ran);
      if (ran.exitCode === 0) throw new Refuted("a construção que devia falhar saiu com 0");
      if (!output.includes("exit code: 3"))
        throw new Error(`a construção que devia falhar não chegou ao passo: ${saidBy(ran)}`);
      if (!output.includes("saida-42") || !output.includes("erro-51"))
        throw new Refuted(`a saída do passo que falha não veio: ${saidBy(ran)}`);
      return "a que falha trouxe a saída do passo";
    });
    return `${constructed}; ${refused}`;
  }

  async function birth(): Promise<string> {
    if (snapshot === null) throw new Error("não há objeto, pelo motivo que está no passo 2");
    const created = await account.create({ snapshot: snapshot.id });
    if (created === null) throw failureOf("a Sandbox não nasceu", lastFailure());
    const window = provider.propagationMinutes * 60;
    let last = "";
    const isAlive = await until(window, 0.5, async () => {
      last = await account.read(created);
      return last === "alive" || last === "terminal";
    });
    const read = elapsedSince(created.since);
    // Until here it has no end at Lizard, and nothing else is asked before.
    const ending = await account.giveEnd(created).then(
      () => "a Lizard aceitou o prazo de 60 minutos",
      (error: Error) => `a Lizard não deu o prazo de 60 minutos: ${error.message}`,
    );
    if (last === "failed") throw failureOf("`read` não concluiu", lastFailure());
    if (!isAlive || last !== "alive")
      throw new Refuted(`\`read\` devia dizer \`alive\`, e disse \`${last}\`; ${ending}`);
    machine = created;
    if (!(await until(window, 0.5, () => isFound(created), created.since))) {
      const answer = await provider.find(access, created.resource, []);
      if (answer.kind === "failed") throw failureOf("`find` não concluiu", lastFailure());
      throw new Refuted(
        `\`find\` não achou a Sandbox em ${provider.propagationMinutes} minutos; ${ending}`,
      );
    }
    measure("appearance", `leitura em ${read} e busca até ${elapsedSince(created.since)}`);
    return ending;
  }

  async function commands(): Promise<string> {
    const { link, created } = inside();
    await open(link, created);
    const once = {
      id: randomUUID(),
      invocation: null,
      // The second time, it would write two lines.
      argv: ["sh", "-c", "echo uma >>prova; cat prova"],
      cwd: "/workspace",
      seconds: 60,
      maxOutputBytes: 1024,
    };
    for (const what of ["um comando", "a mesma identidade outra vez"]) {
      const ran = await answerOf(link.run(once));
      if (ran.kind !== "finished" || ran.exitCode !== 0 || textOf(ran) !== "uma")
        throw new Refuted(`${what} respondeu \`${ran.kind}\`: ${saidBy(ran)}`);
    }
    const long = {
      ...once,
      id: randomUUID(),
      argv: ["sh", "-c", "echo x >longo; sleep 300"],
      seconds: 360,
    };
    const running = answerOf(link.run(long));
    const hasBegun = await Promise.race([
      // One that already ended says how, below, or here why it failed.
      running.then(() => true),
      until(60, 1, async () => {
        const seen = await answerOf(link.read({ path: "/workspace/longo", maxBytes: 16 }));
        return seen.kind === "read" && seen.content.length > 0;
      }),
    ]);
    if (!hasBegun) throw new Refuted("o comando longo não começou em 60 s");
    const asked = clock.elapsed();
    await answerOf(link.interrupt(long.id));
    const { kind } = await running;
    if (kind !== "interrupted")
      throw new Refuted(`o comando interrompido respondeu \`${kind}\`, e não \`interrupted\``);
    return `o comando interrompido acabou em ${elapsedSince(asked)}`;
  }

  async function transfers(): Promise<string> {
    const { link } = inside();
    const [from, into] = [join(folder, "sent"), join(folder, "received")];
    const content = randomBytes(fileBytes);
    await writeFile(from, content);
    const path = "/workspace/arquivo";
    const begin = clock.elapsed();
    const placed = await answerOf(link.place({ from, path, seconds: 900 }));
    if (placed.kind !== "placed") throw new Refuted(`pôr respondeu \`denied\`: ${placed.detail}`);
    const half = clock.elapsed();
    const placing = inSeconds((half - begin) / 1000);
    const taken = await answerOf(link.take({ path, into, maxBytes: fileBytes, seconds: 900 }));
    const taking = elapsedSince(half);
    if (taken.kind !== "taken") throw new Refuted(`trazer respondeu \`${taken.kind}\``);
    if (sha256(await readFile(into)) !== sha256(content))
      throw new Refuted("o SHA-256 do que voltou não é o do que foi");
    await inform("many-files", async () => {
      const archive = join(folder, "many.tar");
      await writeFile(archive, tar(manyEntries()));
      const start = clock.elapsed();
      const folderOf = { from: archive, path: "/workspace/muitos", seconds: 90 };
      const { kind } = await answerOf(link.unpack(folderOf));
      return `\`${kind}\` em ${elapsedSince(start)}`;
    });
    return `pôr 40 MiB levou ${placing}, e trazer, ${taking}, na rede de quem roda o roteiro`;
  }

  async function verification(): Promise<string> {
    const { link } = inside();
    const { items } = await answerOf(link.verify({ seconds: 900 }));
    const states = new Map(items.map(({ id, state }) => [id, state]));
    const wrong = (await constructionFiles.contract())
      .filter((id) => states.get(id) !== "met")
      .map((id) => `${id} ${states.get(id) ?? "não veio"}`);
    if (wrong.length > 0) throw new Refuted(`no relatório: ${wrong.join(", ")}`);
    return `${states.size} itens, todos \`met\``;
  }

  async function ending(): Promise<string> {
    const { created } = inside();
    const begin = clock.elapsed();
    const first = await end(created);
    if (first !== "accepted") throw failureOf(`\`end\` respondeu \`${first}\``, lastFailure());
    let last = "";
    const isOver = await until(
      120,
      2,
      async () => {
        last = await account.read(created);
        return last === "terminal" || last === "absent";
      },
      begin,
    );
    if (last === "failed") throw failureOf("`read` não concluiu", lastFailure());
    if (!isOver) throw new Refuted("a Sandbox continuava viva 2 minutos depois de `end`");
    const over = `\`${last}\` em até ${elapsedSince(begin)}`;
    const again = await provider.end(access, created.instance);
    if (again !== "accepted")
      throw failureOf(`o segundo \`end\` respondeu \`${again}\``, lastFailure());
    const never = await provider.read(access, "never-existed-7q2x");
    if (never === "failed")
      throw failureOf("a leitura de uma identidade que nunca existiu", lastFailure());
    if (never !== "absent")
      throw new Refuted(`uma identidade que nunca existiu foi lida como \`${never}\``);
    return over;
  }

  async function snapshots(): Promise<string> {
    if (snapshot === null) throw new Error("não há objeto, pelo motivo que está no passo 2");
    const { object } = snapshot;
    const begin = clock.elapsed();
    let last = "";
    const isErased = await until(120, 2, async () => {
      await account.eraseSnapshots();
      const answer = await provider.readObject(access, object);
      last = answer.kind === "failed" ? lastFailure() : answer.kind;
      return answer.kind === "absent";
    });
    if (!isErased)
      throw failureOf("2 minutos depois de apagado, o snapshot ainda aparece como", last);
    return `sumiu em até ${elapsedSince(begin)}`;
  }

  return [
    { name: "1. `account`, com a chave certa e com uma recusada", run: accounts },
    {
      name: "2. Construir uma Declaração mínima até o objeto ficar pronto, e outra que falha",
      run: construction,
    },
    { name: "3. Criar a partir do objeto; `read` a diz viva, e `find` a acha", run: birth },
    {
      name: "4. `hello`; um comando; a mesma identidade, sem rodar de novo; `interrupt`",
      run: commands,
    },
    { name: "5. Pôr e trazer 40 MiB, com o SHA-256", run: transfers },
    { name: "6. `verify` devolve o relatório inteiro", run: verification },
    {
      name: "7. `end`; parada em até 2 minutos; outro `end`; uma identidade que nunca existiu",
      run: ending,
    },
    { name: "8. Os snapshots do roteiro são apagados", run: snapshots },
  ];
}

/** Each file has 1 KiB, in folders of 100. */
function* manyEntries(): Generator<TarEntry> {
  const content = [Buffer.alloc(1024, "x")];
  for (let file = 0; file < manyFiles; file += 1) {
    const path = `p${Math.floor(file / 100)}`;
    if (file % 100 === 0) yield { path, content: null };
    yield { path: `${path}/${file}`, content, bytes: 1024, isExecutable: false };
  }
}

export const measures = {
  appearance: "Quanto uma Sandbox nova demora a aparecer, contado do pedido de criação",
  ending: "Como a leitura vê a Sandbox 10 s depois de um encerramento aceito",
  "other-project": "O que a lista responde sobre um projeto que a chave não vê (um inventado)",
  "many-files": `Pôr uma pasta de ${manyFiles} arquivos de 1 KiB, num prazo de 90 s`,
  compression: "O `content-encoding` da resposta que traz uma peça de arquivo",
} as const;
export type Measured = keyof typeof measures;
