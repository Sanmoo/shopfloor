import { type ChildProcess, fork } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { run } from "../program.ts";
import { type Destination, interruptible, isPublished, publish, rowOf } from "../proofs.ts";
import type { Part } from "../run-parts.ts";
import { confirm } from "../terminal.ts";
import { hideAccount } from "./subscription/account.ts";
import { envFor, logIn, usualLogin } from "./subscription/login.ts";

const destination: Destination = {
  issue: 184,
  title: "## Resultado do teste com a assinatura",
  mark: "subscription-proofs",
};
const script = fileURLToPath(
  new URL("../../../packages/execution/test/real/subscription.ts", import.meta.url),
);

const introduction = `
Isto usa um pouco da cota da sua assinatura da Anthropic. São no máximo duas tarefas mínimas, com o agente que a Factory
usa e o \`claude-sonnet-5-6\`: na primeira, o modelo chama uma ferramenta de mentira e devolve a palavra que ela responde;
na segunda, só diz «ready». Ao todo, três ou quatro pedidos curtos. Com o saldo extra desligado, nada é cobrado à parte.
Nenhum comando do modelo roda nesta máquina.
Fora o login, deve levar poucos minutos. Cada tarefa tem até 5 minutos, e o pior caso são 20.
Antes de continuar, feche o Claude Code e o Pi desta máquina: um deles pode renovar o seu login de sempre no meio, e a
última prova diria que ele mudou.
Você vai entrar no navegador. É um login à parte, numa pasta temporária que o roteiro apaga no fim, também se algo
falhar, com Ctrl+C ou se o terminal fechar. O seu login de sempre não é aberto nem alterado.
O resultado vai para a issue ${destination.issue}, que é pública: só frases deste roteiro e números. Antes, ele diz em que pasta está
o que vai publicar, e pergunta.
No resultado, «reprovou» é o contrário do que a spec espera. «Falhou» é uma prova que não chegou a responder: resolva o
motivo, que aparece na tela, e rode de novo. Se esta parte já aparece como feita, responda «s» a «Refazer?».
Se o motivo falar em saldo extra (\`extra usage\` ou \`usage credits\`), não o ligue: comente na issue ${destination.issue}.`;

export const subscription = subscriptionPart({
  name: "Teste da assinatura",
  proofs: "one-agent",
  destination,
  introduction,
});

interface Asked {
  readonly name: string;
  /** Which ones the program of the agents runs. */
  readonly proofs: "one-agent" | "two-agents";
  readonly destination: Destination;
  readonly introduction: string;
}

/** With a login of its own, which lasts only as long as the proofs. */
export function subscriptionPart({ name, proofs, destination, introduction }: Asked): Part {
  return {
    name,
    writes: [],
    missing: async () => {
      const { code, stdout, stderr } = await run(process.execPath, [script]);
      if (code !== 0)
        throw new Error(`o programa dos agentes não abre: rode \`npm ci\`. ${stderr.trim()}`);
      const missing = JSON.parse(stdout) as string[];
      if (!(await hasClaude())) missing.push("o programa `claude`");
      if (missing.length > 0) return missing;
      console.log(introduction);
      return (await confirm("Usar a cota e começar?")) ? [] : ["o seu sim"];
    },
    isDone: () => isPublished(destination),
    run: async () => {
      const { rows, samples, left } = await proveAll(proofs, destination.mark);
      await publish(
        destination,
        rows.map(({ name, result, otherwise }) => rowOf(name, result, otherwise)),
        [],
        samples,
      );
      if (left !== undefined) throw new Error(left);
      if (rows.some(({ result }) => /^(reprovou|falhou)/.test(result)))
        throw new Error(`nem toda prova passou: a issue ${destination.issue} diz o que fazer`);
    },
  };
}

const hasClaude = (): Promise<boolean> =>
  run("claude", ["--version"], { env: envFor("/nonexistent") }).then(
    ({ code }) => code === 0,
    () => false,
  );

interface Row {
  readonly name: string;
  readonly result: string;
  readonly otherwise: string;
}

/** Whatever happens, ends the agents and erases the login. */
const proveAll = (proofs: Asked["proofs"], mark: string) =>
  interruptible(
    "encerro os agentes e apago o login de teste. Nada foi publicado. Outro Ctrl+C devolve o terminal, e a limpeza termina sem ele.",
    async (signal) => {
      const before = usualLogin();
      const folder = mkdtempSync(join(tmpdir(), `${mark}-`));
      const login = join(folder, "login");
      mkdirSync(login, { mode: 0o700 });
      const { samples, lineOf } = hideAccount(login);
      // Before the login: if this process dies, it is the one that erases the folder.
      const agents = fork(script, [folder, proofs], {
        detached: true,
        env: {},
        stdio: ["ignore", "ignore", "pipe", "ipc"],
      });
      const errors = agents.stderr === null ? "" : text(agents.stderr);
      const death = new AbortController();
      agents.once("exit", () => {
        death.abort(new Error("o programa dos agentes parou no meio: rode de novo"));
      });
      const over = AbortSignal.any([signal, death.signal]);
      const rows: Row[] = [];
      let left: string | undefined;
      try {
        await logIn(login, over);
        await Promise.race([listen(agents, rows, lineOf), once(over, "abort")]);
        over.throwIfAborted();
        rows.push(usualLoginRow(before));
      } catch (error) {
        const reason = death.signal.aborted ? await errors : "";
        if (reason !== "") console.log(lineOf(reason));
        throw error;
      } finally {
        left = await erase(agents, folder);
      }
      return { rows, samples, left };
    },
  );

/** Starts the proofs, and shows what they tell until the last one. */
function listen(
  agents: ChildProcess,
  rows: Row[],
  lineOf: (text: string) => string,
): Promise<void> {
  return new Promise((resolve) => {
    agents.on("message", (message) => {
      const told = message as Told;
      switch (told.kind) {
        case "progress":
          console.log(told.text);
          break;
        case "heard":
          console.log(lineOf(told.text));
          break;
        case "row":
          console.log(`  ${told.result}`);
          rows.push(told);
          break;
        case "ended":
          resolve();
      }
    });
    agents.send("the login is ready", () => {
      // If it does not arrive, that program is gone, and its end is what counts.
    });
  });
}

/** What the program of the agents says. Only `heard` has words that are not of the script. */
type Told =
  | { readonly kind: "ended" }
  | { readonly kind: "progress" | "heard"; readonly text: string }
  | ({ readonly kind: "row" } & Row);

function usualLoginRow(before: string): Row {
  const same = before === "" ? "não existe, como antes" : "tem o mesmo tamanho e a mesma data";
  const result =
    usualLogin() === before ? `passou: o arquivo ${same}` : "reprovou: o arquivo dele mudou";
  const name = "O login de sempre do usuário";
  console.log(`- ${name}\n  ${result}`);
  const otherwise = "Se o Claude Code ou o Pi estava aberto, feche-o e rode de novo";
  return { name, result, otherwise };
}

/** Returns what the person has to do, if something is left. */
async function erase(agents: ChildProcess, folder: string): Promise<string | undefined> {
  console.log("Encerro os agentes e apago o login de teste.");
  // It ends them and erases the folder, also without this process.
  if (agents.connected) agents.disconnect();
  if (agents.exitCode === null && agents.signalCode === null) await once(agents, "exit");
  try {
    rmSync(folder, { recursive: true, force: true, maxRetries: 10 });
  } catch {
    return attention(`não consegui apagar ${folder}, que tem um login da sua conta. Apague-a`);
  }
  if (agents.exitCode === 2)
    return attention("um agente de teste pode não ter saído. Para encerrá-lo, reinicie a máquina");
  console.log("Não sobrou nada.");
  return undefined;
}

function attention(what: string): string {
  console.log(`Atenção: ${what}.`);
  return what;
}
