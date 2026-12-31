/**
 * The agent process with a real login of Anthropic: it spends the quota of a subscription, four turns at most. Only a
 * person runs it, by `npm run person -- 0.1`, which asks before and makes the login.
 *
 * `node subscription.ts` prints, in JSON, what this machine does not have. `fork("subscription.ts", [folder, proofs])`
 * waits for any message, when the login is in `<folder>/login`, and tells what happens by `Told`. `proofs` is a name of
 * `proofsBy`. When the channel closes, as when who started it dies, it ends the agents and erases the folder.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { hasClaudeCode } from "../../src/adapters/agent-process/bridge.ts";
import { checkIsolation } from "../../src/adapters/agent-process/machine-checks.ts";
import { agentProcesses } from "../../src/adapters/agent-process/processes.ts";
import { agentSessions } from "../../src/adapters/agent-process/sessions.ts";
import type {
  AgentOrder,
  AgentProcess,
  CountedMessage,
  FailureCategory,
  ProcessIdentity,
  TurnEnd,
  TurnMessage,
} from "../../src/application/agent-port.ts";
import { agentHost } from "../doubles/agent-host.ts";

type Row = { readonly name: string; readonly result: string; readonly otherwise: string };
/** Only `heard` has words that are not of this script: they can have something of the account. */
type Told =
  | { readonly kind: "ended" }
  | { readonly kind: "progress" | "heard"; readonly text: string }
  | ({ readonly kind: "row" } & Row);

/** What was seen contradicts the spec. */
class Refuted extends Error {}
/** The proof did not get to an answer. */
class Unanswered extends Error {}

const minutes = 5;

const failures: Record<FailureCategory, string> = {
  transient: "falha passageira, da rede ou da Anthropic",
  quota: "a cota da assinatura acabou",
  credits: "a Anthropic pediu saldo extra",
  request: "a Anthropic recusou o pedido",
  unknown: "um erro que a Factory não conhece",
};

const interruption = new AbortController();
const { signal } = interruption;

function tell(told: Told): void {
  // Nobody hears any more, and what is left is to erase.
  if (process.connected) process.send?.(told);
}
const progress = (text: string) => tell({ kind: "progress", text });
const heard = (text: string) => tell({ kind: "heard", text });

/** Throws when the time ends, or when who started this goes away. */
async function withinLimit<Result>(work: Promise<Result>): Promise<Result> {
  const over = new AbortController();
  const limit = sleep(minutes * 60_000, undefined, {
    signal: AbortSignal.any([signal, over.signal]),
  }).then(() => {
    throw new Unanswered(`sem resposta em ${minutes} minutos`);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    over.abort();
  }
}

type Agent = AgentProcess & {
  readonly invocation: string;
  /** What the model called. */
  readonly tools: readonly string[];
  readonly counted: readonly CountedMessage[];
};

/** The agents of the product, with this script in the place of the Controller. */
function createAgents(folder: string) {
  const directory = join(folder, "records");
  const copy = join(folder, "copy");
  const processes = agentProcesses({ directory, log: ({ error }) => heard(String(error)) });
  /** The identity comes when it is ready. */
  const opened = new Map<string, ProcessIdentity | null>();
  /** Nobody can guess it: who has it called the tool. */
  const word = randomBytes(6).toString("hex");

  async function isGone(invocation: string, seconds: number): Promise<boolean> {
    const identity = opened.get(invocation) ?? null;
    for (const limit = Date.now() + seconds * 1000; Date.now() < limit; await sleep(100)) {
      if ((await processes.read(invocation, identity)) === "gone") return true;
    }
    return false;
  }

  return {
    word,
    isGone,

    async open(invocation: string): Promise<Agent> {
      signal.throwIfAborted();
      mkdirSync(join(copy, ".git"), { recursive: true });
      const { host } = agentHost();
      const tools: string[] = [];
      const counted: CountedMessage[] = [];
      host.beginCall = async ({ tool }) => {
        tools.push(tool);
        return ["bash", "deliverResult"].includes(tool)
          ? { kind: "begun", call: String(tools.length) }
          : { kind: "refused", text: "This test only has bash and deliverResult." };
      };
      // Whatever the command is: nothing of the agent runs in this machine.
      const output = Buffer.from(`${word}\n`);
      host.run = async () => ({ kind: "finished", exitCode: 0, output, dropped: 0 });
      host.counted = async (messages) => {
        for (const { delegation: _, ...message } of messages) counted.push(message);
      };
      const agent = processes.create(
        orderFor({ invocation, login: join(folder, "login"), copy }),
        host,
      );
      opened.set(invocation, null);
      const ready = await withinLimit(agent.ready);
      if (ready.kind === "not-started") {
        heard(ready.reason);
        throw new Refuted("o processo de agente não abriu");
      }
      opened.set(invocation, ready.identity);
      return { ...agent, invocation, tools, counted };
    },

    /** The end of a turn that the model answered. */
    async ask(agent: Agent, message: TurnMessage): Promise<TurnEnd> {
      const end = await withinLimit(agent.turn(message));
      if (end.kind === "lost") {
        heard(end.text);
        throw new Refuted("o processo de agente terminou no meio");
      }
      if (end.kind !== "provider-failed") return end;
      heard(end.text);
      // The others depend on the person, or on the hour.
      const Failure = end.category === "request" ? Refuted : Unanswered;
      throw new Failure(`${failures[end.category]} (${end.category})`, { cause: end.text });
    },

    /** What the agent wrote in its Session, and the Factory reads after its end. */
    async messagesOf({ invocation }: Agent): Promise<readonly CountedMessage[]> {
      const sessions = agentSessions(directory);
      const left = await sessions.left(invocation);
      const [session] = left;
      if (session === undefined || left.length > 1) {
        throw new Refuted(`o agente deixou ${left.length} Sessões, e não uma`);
      }
      const read = await sessions.messages(session.path);
      if (read.kind === "unreadable") throw new Refuted("a Factory não consegue ler a Sessão");
      return read.messages;
    },

    /** Ends every one. False when one may still exist. */
    async end(): Promise<boolean> {
      const gone = [...opened.keys()].map(async (invocation) => {
        await processes.kill(invocation, null);
        return await isGone(invocation, 10);
      });
      return (await Promise.all(gone)).every(Boolean);
    },
  };
}
type Agents = ReturnType<typeof createAgents>;

/** Its name and its form are not in the documentation of Claude Code. */
function credentialOf(folder: string) {
  const path = join(folder, "login/.credentials.json");
  const read = (): { claudeAiOauth?: { expiresAt?: unknown } } => {
    try {
      return JSON.parse(readFileSync(path, "utf8")) ?? {};
    } catch {
      // The reason would repeat what the file has.
      return {};
    }
  };
  const expiresAt = () => read().claudeAiOauth?.expiresAt;
  return {
    isValid: () => Number(expiresAt()) > Date.now(),
    /** Changes only the validity. False when it does not have the form that we know. */
    expire(): boolean {
      if (typeof expiresAt() !== "number") return false;
      const all = read();
      const claudeAiOauth = { ...all.claudeAiOauth, expiresAt: Date.now() - 60 * 60_000 };
      writeFileSync(path, JSON.stringify({ ...all, claudeAiOauth }));
      return true;
    },
  };
}

type Proof = {
  readonly name: string;
  /** What happens when the result contradicts the spec. */
  readonly otherwise: string;
  /** What was seen, in words of this script: they go to a public issue. */
  run(): Promise<string>;
};

const ready = "Answer only with the word ready. Use no tool.";
const waiting = `  Espero o modelo, por até ${minutes} minutos.`;

/** Not a 403: something in the network can answer it. */
const isLoginRefused = ({ cause }: Error): boolean =>
  /^Failed to authenticate(:|\. API Error: 401)/.test(String(cause));

function createProofs(agents: Agents, folder: string): readonly Proof[] {
  const credential = credentialOf(folder);
  let first: Agent | undefined;
  let hasAnswered = false;
  return [
    {
      name: "Abrir dentro do `bwrap`, com o login",
      otherwise: "Um ticket corrige o processo de agente",
      async run() {
        const start = Date.now();
        first = await agents.open("first");
        return `passou: abriu em ${Math.ceil((Date.now() - start) / 1000)} s`;
      },
    },
    {
      name: "Uma chamada de ferramenta",
      otherwise: "Um ticket corrige as ferramentas do agente",
      async run() {
        if (first === undefined) throw new Unanswered("o agente não abriu");
        progress(waiting);
        const end = await agents.ask(
          first,
          begin(
            "Run the command `cat word.txt` once, with the tool bash. It prints one word. Then call deliverResult with that word, and do nothing else.",
          ),
        );
        hasAnswered = true;
        if (!first.tools.includes("bash")) throw new Refuted("o agente não chamou `bash`");
        if (end.kind !== "delivered") throw new Refuted("o agente não entregou o resultado");
        if (!isDeepStrictEqual(end.output, { word: agents.word })) {
          throw new Refuted("o agente entregou outra palavra");
        }
        return "passou: chamou `bash` e entregou a palavra sorteada";
      },
    },
    {
      name: "O custo contado",
      otherwise: "Um ticket corrige a contagem: o limite de custo depende dela",
      async run() {
        if (first === undefined || !hasAnswered) throw new Unanswered("o modelo não respondeu");
        first.askToStop();
        if (!(await agents.isGone(first.invocation, 30))) {
          throw new Refuted("o agente não saiu em 30 s");
        }
        return compare(first.counted, await agents.messagesOf(first));
      },
    },
    {
      name: "A renovação do login",
      otherwise: "Volta ao usuário. Se não consegui provocar, a prova continua a ser a do passo 76",
      async run() {
        // It could still write the login that it knows.
        if (!(await agents.end())) throw new Unanswered("o primeiro agente não saiu");
        if (!credential.expire()) {
          return "não consegui provocar: o arquivo do login não tem a forma que conheço";
        }
        const second = await agents.open("second");
        progress(waiting);
        await agents.ask(second, begin(ready)).catch((error) => {
          // The same login had an answer while it was valid.
          if (!isLoginRefused(error) || !hasAnswered || credential.isValid()) throw error;
          throw new Refuted("com o login vencido, ele não foi renovado, e o modelo não respondeu");
        });
        return credential.isValid()
          ? "passou: com o login vencido, outro agente o renovou e respondeu"
          : "não consegui provocar: o agente respondeu, e o arquivo do login não mudou";
      },
    },
  ];
}

/** In this proof, only a refused login contradicts the spec. */
function unanswered(error: unknown): never {
  throw error instanceof Refuted ? new Unanswered(error.message) : error;
}

function createSharedLoginProofs(agents: Agents, folder: string): readonly Proof[] {
  const credential = credentialOf(folder);
  return [
    {
      name: "Dois agentes no mesmo login, enquanto ele se renova",
      otherwise:
        "Não publique a 0.1: o Builder chama dois revisores ao mesmo tempo. Muda o modo como Execução abre os agentes de um mesmo login, e a decisão volta ao usuário",
      async run() {
        progress(`  Abro os dois agentes, por até ${minutes} minutos.`);
        const both = await Promise.all([agents.open("first"), agents.open("second")]).catch(
          unanswered,
        );
        progress(`  Cada um faz um pedido. Espero os dois, por até ${minutes} minutos.`);
        await Promise.all(both.map((agent) => agents.ask(agent, begin(ready)))).catch(unanswered);

        if (!credential.expire()) {
          return "não consegui provocar: o arquivo do login não tem a forma que conheço";
        }
        progress(
          `  Venci o login. Os dois fazem outro pedido, ao mesmo tempo: espero por até ${minutes} minutos.`,
        );
        const asked = both.map((agent) => agents.ask(agent, { kind: "correct", text: ready }));
        const errors = (await Promise.allSettled(asked)).flatMap((end) =>
          end.status === "rejected" ? [end.reason] : [],
        );
        const refused = errors.filter(isLoginRefused).length;
        if (refused > 0) {
          throw new Refuted(
            `esperava os dois com resposta depois de o login vencer. A Anthropic recusou o login de ${refused} dos 2, e o arquivo dele ficou ${credential.isValid() ? "válido" : "sem validade"}`,
          );
        }
        if (errors.length > 0) unanswered(errors[0]);
        return credential.isValid()
          ? "passou: com o login vencido, os dois responderam, e o arquivo do login mudou"
          : "não consegui provocar: os dois responderam, e o arquivo do login não mudou";
      },
    },
  ];
}

const proofsBy: Readonly<Record<string, typeof createProofs>> = {
  "one-agent": createProofs,
  "two-agents": createSharedLoginProofs,
};

function compare(counted: readonly CountedMessage[], inSession: readonly CountedMessage[]): string {
  const costs = counted.map(({ costMicroUsd }) => costMicroUsd ?? 0);
  const total = costs.reduce((sum, cost) => sum + cost, 0) / 1_000_000;
  const sum = `US$ ${total.toFixed(6).replace(".", ",")}, em ${costs.length} ${costs.length === 1 ? "mensagem" : "mensagens"}`;
  if (!isDeepStrictEqual(counted, inSession)) {
    throw new Refuted(`contou ${sum}, e a Sessão diz outra coisa, em ${inSession.length}`);
  }
  if (total === 0 || costs.includes(0)) {
    throw new Refuted(`há mensagem sem custo conhecido: ${sum}`);
  }
  return `passou: ${sum}, a preço de tabela, que a assinatura não cobra`;
}

async function resultOf(proof: Proof): Promise<string> {
  try {
    return await proof.run();
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof Refuted) return `reprovou: ${error.message}`;
    if (error instanceof Unanswered) return `falhou: ${error.message}`;
    heard(String(error));
    return "falhou: o roteiro quebrou";
  }
}

async function prove(proofs: readonly Proof[]): Promise<void> {
  for (const proof of proofs) {
    signal.throwIfAborted();
    progress(`- ${proof.name}`);
    const { name, otherwise } = proof;
    tell({ kind: "row", name, otherwise, result: await resultOf(proof) });
  }
  tell({ kind: "ended" });
}

async function main(folder: string, proofs: string): Promise<void> {
  const agents = createAgents(folder);
  async function leave(): Promise<void> {
    interruption.abort();
    const isClean = await agents.end();
    await rm(folder, { recursive: true, force: true, maxRetries: 10 });
    // A program that breaks ends with 1.
    process.exit(isClean ? 0 : 2);
  }
  // Who started this may die before it hears.
  if (process.connected) process.once("disconnect", leave);
  else await leave();
  process.once("message", () => {
    prove(proofsBy[proofs]!(agents, folder)).catch((error: unknown) => {
      // Without an interruption, each proof already told what failed.
      if (!signal.aborted) throw error;
    });
  });
}

const workingDirectory = "/workspace/test";
const orderFor = (given: { invocation: string; login: string; copy: string }): AgentOrder => ({
  invocation: given.invocation,
  run: given.invocation,
  agent: { name: "tester", systemPrompt: null, tools: ["bash"], skills: [], mcp: [] },
  profile: {
    // The one of the model Definition.
    profile: {
      name: "sonnet",
      harness: "pi",
      provider: "claude-bridge",
      model: "claude-sonnet-5-6",
      reasoning: "high",
      credential: "claude-login",
    },
    credential: given.login,
    unavailable: null,
  },
  delegates: [],
  result: { word: { type: "text", maxLength: 100, presence: "required" } },
  hasPullRequest: false,
  retries: 0,
  views: [{ from: given.copy, at: workingDirectory }],
  workingDirectory,
  toolOutputs: `/workspace/tool-outputs/${given.invocation}`,
  session: null,
});

const begin = (prompt: string): TurnMessage => ({
  kind: "begin",
  prompt,
  context: {
    kind: "first",
    code: [],
    inputs: "none",
    recovery: [],
    unanswered: [],
    interrupted: [],
    returned: null,
  },
});

const [folder, proofs = ""] = process.argv.slice(2);
if (folder === undefined) {
  const claudeCode = hasClaudeCode() ? [] : ["o Claude Code que o `npm ci` instala: rode `npm ci`"];
  // They go in a list, inside a sentence.
  const isolation = (await checkIsolation()).map((problem) => problem.replace(/\.$/, ""));
  process.stdout.write(JSON.stringify([...isolation, ...claudeCode]));
} else {
  await main(folder, proofs);
}
