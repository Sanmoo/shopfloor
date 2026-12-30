import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { run } from "../program.ts";
import { interruptible, isPublished, publish, rowOf } from "../proofs.ts";
import type { Part } from "../run-parts.ts";
import { createSamples } from "../samples.ts";
import { load } from "../secret-store.ts";
import { confirm } from "../terminal.ts";
import { compile } from "./lizard-proofs/machine.ts";

const mark = "lizard-adapter";
const destination = { issue: 121, title: "## Resultado da passada da Lizard", mark };
const script = fileURLToPath(
  new URL("../../../packages/resources/test/real/lizard.ts", import.meta.url),
);

const introduction = `
Isto gasta crédito da Lizard. Cria 3 Sandboxes \`small\`, uma por vez, e 1 snapshot, que existe por alguns minutos. Uma
\`small\` custava US$ 0,0162 por hora em 23/10/2026: a conta fica perto de US$ 0,01, dentro do uso já incluído no plano
pago. Deve levar de 5 a 15 minutos, conforme a rede. Deixe o terminal aberto e a máquina ligada.
Atenção: uma das Sandboxes nasce sem prazo de vida, porque é assim que a Factory a cria. O roteiro lhe dá 60 minutos em
seguida. Se a máquina desligar antes disso, ou se a Lizard recusar o prazo, ela custa perto de US$ 0,39 por dia até
alguém a apagar.
No fim, apaga tudo o que criou, também se algo falhar, com Ctrl+C ou se o terminal fechar. Se a máquina desligar no
meio, rode de novo: ele começa por apagar o que sobrou.
Não rode duas vezes ao mesmo tempo: uma execução apaga o que é da outra.
O resultado vai para a issue 121, que é pública. Antes, ele diz em que pasta está o que vai publicar, e pergunta.
No resultado, «reprovou» é a Lizard ou o adaptador que contraria a spec. «Falhou» é um passo que não chegou a
responder: rode de novo e, se esta parte já aparece como feita, responda «s» a «Refazer?».`;

const loadKey = () => load(["LIZARD_API_KEY"])?.LIZARD_API_KEY.trim();

export const lizardAdapter: Part = {
  name: "Passada da Lizard",
  writes: [],
  missing: async () => {
    const missing: string[] = [];
    if (loadKey() === undefined)
      missing.push("a cópia local da chave da Lizard, que a parte «Lizard» grava");
    if (!(await hasGo())) missing.push("o Go 1.26.3 ou posterior nesta máquina");
    if (missing.length > 0) return missing;
    console.log(introduction);
    return (await confirm("Gastar e começar?")) ? [] : ["o seu sim"];
  },
  isDone: () => isPublished(destination),
  run: async () => {
    const key = loadKey();
    if (key === undefined) throw new Error("a cópia local da chave da Lizard sumiu");
    const samples = createSamples();
    samples.protect(key);
    const { rows, isClean } = await passThrough(key, samples.clean);
    await publish(
      destination,
      rows.map(({ name, result, otherwise }) => rowOf(name, result, otherwise)),
      [],
      samples,
    );
    if (!isClean)
      throw new Error(
        "pode ter sobrado algo, como dito acima: rode de novo e responda «s» a «Refazer?», ou apague no painel",
      );
    if (rows.some(({ result }) => /^(reprovou|falhou)/.test(result)))
      throw new Error(`nem todo passo passou: veja o resultado na issue ${destination.issue}`);
  },
};

const hasGo = (): Promise<boolean> =>
  run("go", ["version"]).then(
    ({ code }) => code === 0,
    () => false,
  );

interface Passage {
  readonly rows: readonly {
    readonly name: string;
    readonly result: string;
    readonly otherwise: string;
  }[];
  readonly isClean: boolean;
}

async function passThrough(key: string, clean: (text: string) => string): Promise<Passage> {
  const folder = mkdtempSync(join(tmpdir(), `${mark}-`));
  try {
    await compile(folder);
    return await interruptible(
      "apago tudo o que criei. Outro Ctrl+C devolve o terminal, e a limpeza continua sem ele por até 5 minutos: não rode de novo antes disso.",
      async (signal) => {
        signal.throwIfAborted();
        const child = spawn(process.execPath, [script, folder], {
          // It goes on erasing without this process and without the terminal.
          detached: true,
          env: { LIZARD_API_KEY: key },
        });
        // For it, the end of this input is an interruption: it also comes if this process dies.
        signal.addEventListener("abort", () => child.stdin.end());
        child.stdin.on("error", () => {
          // It is gone, and the exit code tells what happened.
        });
        createInterface(child.stderr).on("line", (line) => {
          console.log(clean(line));
        });
        const [output, [code]] = await Promise.all([text(child.stdout), once(child, "close")]);
        if (output === "")
          throw new Error(
            `parou antes do fim, com código ${code}. O motivo, se ele chegou a dizer, está acima. Se rodar de novo, ele começa por apagar o que sobrou`,
          );
        return JSON.parse(output) as Passage;
      },
    );
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
