import { createHash, randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { Lizard, type ProcessResult, type SandboxInfo } from "@lizard-build/sdk";
import { passed, type Proof, Refuted } from "../../proofs.ts";
import { type Account, apiUrl, type Created, isOver } from "./account.ts";
import { brokenDockerfile, construct, exampleDockerfile, type Tools } from "./image.ts";
import {
  base,
  commandOf,
  endedOf,
  isCut,
  type Machine,
  NoAnswer,
  outputOf,
  pull,
  socket,
  start,
  succeeded,
  tailOf,
} from "./machine.ts";
import { samples } from "./samples.ts";

const root = "/img/rootfs";
const mebibyte = 1024 * 1024;

/** The nine of the spec, in the order in which they run: the last one can fill the disk of the machine. */
export function createProofs(tools: Tools): readonly Proof[] {
  let image: Promise<Machine> | undefined;
  const inImage = async (): Promise<Machine> => {
    const isFirst = image === undefined;
    image ??= startImage(tools);
    const machine = await image.catch((error: unknown) => {
      // The first proof that asks tells why. The others only do not repeat it.
      if (isFirst) throw error;
      throw new Error("não há Sandbox da imagem, pelo motivo que está na prova do servidor");
    });
    await tools.account.prolong(machine);
    return machine;
  };
  return [
    listing(tools),
    labels(tools),
    failedConstruction(tools),
    server(tools, inImage),
    ...[endOfGroup, docker, userNamespace, wholeAnswer, gibibyte].map((create) => create(inImage)),
  ];
}

async function startImage(tools: Tools): Promise<Machine> {
  const created = await construct(tools, exampleDockerfile, async (built, auxiliary) => {
    if (!succeeded(built)) throw new Error(`a construção falhou: ${tailOf(built)}`);
    return tools.account.copy(auxiliary);
  });
  return start(created, tools.signal, root);
}

type InImage = () => Promise<Machine>;

/** For the proofs that are about the answer of the program. In the others, the lack of it proves nothing. */
const expectAnswer = async <Result>(asked: Promise<Result>): Promise<Result> =>
  asked.catch((error: unknown) => {
    throw error instanceof NoAnswer ? new Refuted(error.message) : error;
  });

const listing = ({ account, signal }: Tools): Proof => ({
  name: "Uma instância nova aparece na listagem, em 10 criações; 5 vivas aparecem em 5 leituras",
  otherwise:
    "A janela é o dobro do maior tempo, no mínimo 5 minutos. Acima de 15, ou se uma viva some, a Lizard reprova",
  run: async () => {
    const alive: Created[] = [];
    let slowest = 0;
    try {
      for (let count = 1; count <= 10; count += 1) {
        const oldest = alive.length === 5 ? alive.shift() : undefined;
        if (oldest !== undefined && !(await account.remove(oldest)))
          throw new Error("não consegui apagar uma Sandbox, e por isso não crio outra");
        const begin = performance.now();
        const created = await account.create();
        alive.push(created);
        await untilListed(account, created, begin, signal);
        slowest = Math.max(slowest, secondsSince(begin));
      }
      await expectAllListed(account, alive, signal);
    } finally {
      for (const created of alive) await account.remove(created);
    }
    const minutes = Math.max(5, Math.ceil((slowest * 2) / 60));
    return `${passed}: a mais lenta apareceu ${slowest.toFixed(1)} s depois do pedido. A janela é de ${minutes} minutos`;
  },
});

async function untilListed(
  account: Account,
  created: Created,
  begin: number,
  signal: AbortSignal,
): Promise<void> {
  while ((await missingOf(account, [created])).length > 0) {
    // Twice this is the longest window that the spec accepts.
    if (secondsSince(begin) > 450)
      throw new Refuted("uma criação não apareceu na listagem em 7,5 minutos");
    await sleep(1000, undefined, { signal });
  }
}

async function expectAllListed(
  account: Account,
  alive: readonly Created[],
  signal: AbortSignal,
): Promise<void> {
  for (let reading = 1; reading <= 5; reading += 1) {
    await sleep(5000, undefined, { signal });
    const [lost] = await account.recorded("list", () => missingOf(account, alive));
    if (lost === undefined) continue;
    const status = (await account.read(lost.sandbox.sandboxId))?.status ?? "ausente";
    throw new Refuted(
      `na leitura ${reading}, a listagem não trouxe uma das 5. Lida pela identidade, está no estado «${status}»`,
    );
  }
}

async function missingOf(account: Account, all: readonly Created[]): Promise<readonly Created[]> {
  const listed = new Set((await account.list()).map(({ sandboxId }) => sandboxId));
  return all.filter(({ sandbox }) => !listed.has(sandbox.sandboxId));
}

const labels = ({ account, signal }: Tools): Proof => ({
  name: "As etiquetas mandadas em `create` voltam na leitura, também a partir de um snapshot",
  otherwise: "Reprova",
  run: async () => {
    const source = await account.create();
    try {
      await account.recorded("read-alive", () => expectLabels(account, source));
      await sampleCalls(account, source);
      const copy = await account.copy(source);
      try {
        await expectLabels(account, copy);
      } finally {
        await account.remove(copy);
      }
      await sampleEnd(account, source, signal);
    } finally {
      await account.remove(source);
    }
    return passed;
  },
});

async function expectLabels(account: Account, { sandbox, labels }: Created): Promise<void> {
  const found = (await account.read(sandbox.sandboxId))?.metadata ?? {};
  const wrong = Object.keys(labels).filter((name) => found[name] !== labels[name]);
  if (wrong.length > 0) throw new Refuted(`não voltou como foi: ${wrong.join(", ")}`);
}

/** What no proof does. */
async function sampleCalls({ sample }: Account, { sandbox }: Created): Promise<void> {
  const exec = (script: string) => () =>
    sandbox.process.exec(["sh", "-c", script], { envs: { PROVA: "prova" }, timeoutMs: 60_000 });
  const path = "/tmp/prova.txt";
  const stranger = new Lizard({ apiKey: "liz_refused", apiUrl });

  await sample("exec-finished", exec('echo "$PROVA"'));
  await sample("exec-truncated", exec("head -c 600000 /dev/zero | tr '\\0' x"), (_status, body) =>
    isCut(body as ProcessResult),
  );
  await sample("file-written", () => sandbox.fs.write(path, Buffer.from("prova\n")));
  await sample("file-read", () => sandbox.fs.readBytes(path));
  await sample(
    "key-refused",
    () => stranger.projects.list(),
    (status) => status === 401,
  );
}

async function sampleEnd(
  { read, sample }: Account,
  { sandbox }: Created,
  signal: AbortSignal,
): Promise<void> {
  const shows = (status: number, body: unknown): boolean =>
    status === 404 || isOver((body as SandboxInfo).status ?? "deleted");
  await sample("deleted", () => sandbox.kill());
  for (const limit = Date.now() + 2 * 60_000; Date.now() < limit;) {
    await sample("read-deleted", () => read(sandbox.sandboxId), shows);
    if (samples.isKept("read-deleted")) return;
    await sleep(2000, undefined, { signal });
  }
}

const failedConstruction = (tools: Tools): Proof => ({
  name: "Uma construção que falha devolve a saída do passo",
  otherwise: "Reprova",
  run: () =>
    construct(tools, brokenDockerfile, async (built) => {
      const output = outputOf(built);
      const isWhole = output.includes("saida-42") && output.includes("erro-51");
      if (built.kind !== "finished" || succeeded(built) || !isWhole)
        throw new Refuted(`a saída do passo não veio: ${tailOf(built)}`);
      return `${passed}: ${tailOf(built)}`;
    }),
});

const server = ({ signal }: Tools, inImage: InImage): Proof => ({
  name: "O servidor continua vivo depois da chamada que o iniciou; um comando de 15 minutos termina, consultado por chamadas curtas; morto o servidor, o vigia inicia outro",
  otherwise: "Volta ao usuário: o programa depende disso",
  run: async () => {
    // To be here, the server already answered to another call.
    const machine = await expectAnswer(inImage());
    const begin = performance.now();
    const long = {
      ...commandOf(["sh", "-c", "sleep 900; echo fim"], 1200),
      id: "prova-15-minutos",
    };
    console.log("  Espero 15 minutos pelo fim do comando.");
    const ended = endedOf(await expectAnswer(machine.ask(long)));
    const seconds = Math.round(secondsSince(begin));
    if (!succeeded(ended) || ended.stdout.toString() !== "fim\n" || seconds < 900)
      throw new Refuted(`o comando de 15 minutos acabou em ${seconds} s: ${tailOf(ended)}`);

    const [first] = await machine.processesWith("server", socket);
    if (first === undefined) throw new Error("não achei o processo do servidor");
    await machine.shell(`kill -KILL ${first}`);
    const restart = performance.now();
    while (!(await isAnotherServer(machine, first))) {
      if (secondsSince(restart) > 60)
        throw new Refuted("morto o servidor, nenhum outro respondeu em 60 s");
      await sleep(1000, undefined, { signal });
    }
    const { kind } = await machine.ask(long);
    if (kind !== "lost")
      throw new Refuted(
        `o servidor novo devia responder \`lost\` ao comando de antes, e respondeu \`${kind}\``,
      );
    return `${passed}: o comando acabou em ${seconds} s, e outro servidor respondeu`;
  },
});

/** The first process with that name is the server: what it has just created may still have its arguments. */
async function isAnotherServer(machine: Machine, previous: number): Promise<boolean> {
  const [first] = await machine.processesWith("server", socket);
  if (first === undefined || first === previous) return false;
  return machine.ask({ op: "hello" }).then(
    ({ kind }) => kind === "ready",
    // It may not accept yet. Who calls gives up in one minute.
    () => false,
  );
}

const endOfGroup = (inImage: InImage): Proof => ({
  name: "`end` mata um processo que se desligou do comando",
  otherwise: "Reprova",
  run: async () => {
    const machine = await inImage();
    // The number is its name: no other process of the machine has it.
    const [group, duration] = ["prova-end", "86399"];
    const detach = `setsid sleep ${duration} >/dev/null 2>&1 & sleep 1`;
    const ended = endedOf(await machine.ask(commandOf(["sh", "-c", detach], 60, group)));
    const detached = await machine.processesWith(duration);
    if (!succeeded(ended) || detached.length === 0)
      throw new Error(`o processo desligado não ficou vivo depois do comando: ${tailOf(ended)}`);
    const { kind } = await machine.ask({ op: "end", group });
    const left = await machine.processesWith(duration);
    if (kind !== "ended" || left.length > 0)
      throw new Refuted(`\`end\` respondeu \`${kind}\`, e ficaram ${left.length} processos`);
    return passed;
  },
});

const docker = (inImage: InImage): Proof => ({
  name: "O `dockerd` sobe com o servidor e roda um container",
  otherwise: "Volta ao usuário: a construção da Imagem também depende disso",
  run: async () => {
    const machine = await inImage();
    const { items = [] } = await machine.ask({ op: "verify" });
    const daemon = items.find(({ id }) => id === "docker");
    if (daemon?.state !== "met")
      throw new Refuted(`o \`dockerd\` não subiu: ${daemon?.detail?.slice(-600) ?? "sem detalhe"}`);
    await pull(machine);
    const argv = ["docker", "run", "--rm", base, "echo", "container"];
    const ended = endedOf(await machine.ask(commandOf(argv, 300)));
    if (!succeeded(ended) || ended.stdout.toString() !== "container\n")
      throw new Refuted(`o container não rodou: ${tailOf(ended)}`);
    return passed;
  },
});

const userNamespace = (inImage: InImage): Proof => ({
  name: "`unshare -U` funciona para o usuário da Imagem",
  otherwise: "Só informa: os testes do alvo que o exigem não rodam na Sandbox",
  run: async () => {
    const machine = await inImage();
    const unshare = ["unshare", "-U", "true"];
    const asCommon = ["setpriv", "--reuid=1000", "--regid=1000", "--clear-groups", ...unshare];
    const results: string[] = [];
    for (const [who, argv] of [
      ["o usuário da imagem, que é root", unshare],
      ["um usuário comum", asCommon],
    ] as const) {
      const ended = endedOf(await machine.ask(commandOf(argv, 60)));
      results.push(
        `para ${who}, ${succeeded(ended) ? "funciona" : `não funciona: ${tailOf(ended)}`}`,
      );
    }
    return results.join("; ");
  },
});

const wholeAnswer = (inImage: InImage): Proof => ({
  name: "Uma resposta de 350 KiB do cliente volta inteira pelo `exec`",
  otherwise: "O limite de cada saída de `run` baixa, e volta ao usuário",
  run: async () => {
    const machine = await inImage();
    // As text: the end of it goes to the result when it does not come back.
    const output = Buffer.from(randomBytes(64 * 1024).toString("hex"));
    await machine.sandbox.fs.write(`${root}/workspace/saida`, output);
    const script = "cat /workspace/saida; cat /workspace/saida >&2";
    // The biggest answer of the program: the two outputs at their limit, in base64.
    const reply = await expectAnswer(machine.ask(commandOf(["sh", "-c", script], 60)));
    const ended = endedOf(reply);
    if (!succeeded(ended) || !ended.stdout.equals(output) || !ended.stderr.equals(output))
      throw new Refuted(
        `a resposta chegou, e não é a que o programa devia mandar: ${tailOf(ended)}`,
      );
    const size = Math.round(JSON.stringify(reply).length / 1024);
    return `${passed}: a maior resposta do programa tem ${size} KiB, e chegou inteira`;
  },
});

/** A measure, and not a refusal: the network of the person can be the cause. */
class TooSlow extends Error {}

const gibibyte = (inImage: InImage): Proof => ({
  name: "Pôr e trazer 1 GiB, com o SHA-256",
  otherwise: "Mede. Acima de 30 minutos, volta ao usuário",
  run: async () => {
    const machine = await inImage();
    const begin = performance.now();
    const minutes = (): string => (secondsSince(begin) / 60).toFixed(1);
    const expectInTime = (done: string): void => {
      if (secondsSince(begin) > 30 * 60) throw new TooSlow(`passou de 30 minutos, ${done}`);
    };
    try {
      const sha256 = await put(machine, expectInTime);
      const half = minutes();
      if ((await take(machine, expectInTime)) !== sha256)
        throw new Refuted("o que voltou não é o que foi");
      expectInTime(`e tudo levou ${minutes()}`);
      return `${passed}: pôr levou ${half} minutos, e tudo, ${minutes()}, na rede de quem roda o roteiro`;
    } catch (error) {
      if (error instanceof TooSlow) return `${error.message}, na rede de quem roda o roteiro`;
      throw error;
    }
  },
});

const bytes = 1024 * mebibyte;
const path = "/workspace/gibibyte";
const pieceOf = (transfer: string, piece: number): string =>
  `${root}/factory/transfers/${transfer}/${piece}`;

/** The SHA-256 of what was sent. */
async function put(machine: Machine, expectInTime: (done: string) => void): Promise<string> {
  const transfer = randomUUID();
  const sent = createHash("sha256");
  for (let piece = 0; piece < 32; piece += 1) {
    expectInTime(`com ${piece * 32} MiB postos`);
    const content = randomBytes(32 * mebibyte);
    sent.update(content);
    await machine.sandbox.fs.write(pieceOf(transfer, piece), content);
  }
  const sha256 = sent.digest("hex");
  const { kind, detail = "" } = await machine.ask({ op: "place", transfer, path, bytes, sha256 });
  if (kind !== "placed") throw new Refuted(`o arquivo não chegou inteiro: \`${kind}\` ${detail}`);
  return sha256;
}

/** The SHA-256 of what came. */
async function take(machine: Machine, expectInTime: (done: string) => void): Promise<string> {
  const transfer = randomUUID();
  const pieceBytes = 8 * mebibyte;
  const split = { op: "split", transfer, path, maxBytes: bytes, pieceBytes };
  const { kind, detail = "", pieces = 0 } = await machine.ask(split);
  if (kind !== "split") throw new Refuted(`o arquivo não saiu: \`${kind}\` ${detail}`);
  const received = createHash("sha256");
  for (let piece = 0; piece < pieces; piece += 1) {
    expectInTime(`com ${piece * 8} MiB trazidos`);
    received.update(await machine.sandbox.fs.readBytes(pieceOf(transfer, piece)));
  }
  return received.digest("hex");
}

const secondsSince = (begin: number): number => (performance.now() - begin) / 1000;
