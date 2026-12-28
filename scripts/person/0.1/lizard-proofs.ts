import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../program.ts";
import { interruptible, isPublished, publish, runProofs } from "../proofs.ts";
import { messageOf, type Part } from "../run-parts.ts";
import { load } from "../secret-store.ts";
import { confirm, GaveUp } from "../terminal.ts";
import { connect, mark } from "./lizard-proofs/account.ts";
import { compile } from "./lizard-proofs/machine.ts";
import { createProofs } from "./lizard-proofs/proofs.ts";
import { samples } from "./lizard-proofs/samples.ts";

const destination = { issue: 70, title: "## Resultado do teste real da Lizard", mark };

const introduction = `
Isto gasta crédito da Lizard. Cria 15 Sandboxes \`small\`, no máximo 5 ao mesmo tempo, e 2 snapshots, que existem por
segundos. Uma \`small\` custava US$ 0,0162 por hora em 23/10/2026: a conta fica perto de US$ 0,05, dentro do uso já
incluído no plano pago. Leva de 20 minutos a uma hora: uma das provas espera 15 minutos, e outra envia 1 GiB e o traz
de volta, na sua rede, e desiste depois de 30. Deixe o terminal aberto e a máquina ligada.
No fim, apaga tudo o que criou, também se algo falhar, com Ctrl+C ou se o terminal fechar. Se a máquina cair, uma
Sandbox se apaga sozinha em até 1 hora, mas um snapshot, não: rode de novo, e ele começa por apagar o que sobrou.
No resultado, «reprovou» é a Lizard que contraria a spec. «Falhou» é uma prova que não chegou a responder: rode de novo
e, se esta parte já aparece como feita, responda «s» a «Refazer?».`;

/** The ones that the test of the adapter reads. */
const wanted = [
  "projects",
  "create-from-base",
  "create-from-snapshot",
  "read-alive",
  "read-deleted",
  "list",
  "exec-finished",
  "exec-truncated",
  "file-written",
  "file-read",
  "snapshot-created",
  "snapshots-listed",
  "deleted",
  "key-refused",
  "limit-refused",
];

const loadKey = () => load(["LIZARD_API_KEY"])?.LIZARD_API_KEY;

export const lizardProofs: Part = {
  name: "Teste da Lizard",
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
    try {
      const { rows, isClean } = await proveAll();
      await publish(destination, rows, wanted, samples);
      if (!isClean)
        throw new Error(
          "pode ter sobrado algo, como dito acima: rode de novo e responda «s» a «Refazer?», ou apague no painel",
        );
    } catch (error) {
      if (error instanceof GaveUp) throw error;
      // The original stays out: an error of the SDK can carry the key.
      throw new Error(samples.clean(messageOf(error)));
    }
  },
};

const hasGo = (): Promise<boolean> =>
  run("go", ["version"]).then(
    ({ code }) => code === 0,
    () => false,
  );

/** Whatever happens, deletes what it created. */
async function proveAll(): Promise<{ rows: readonly string[]; isClean: boolean }> {
  const key = loadKey();
  if (key === undefined) throw new Error("a cópia local da chave da Lizard sumiu");
  const folder = mkdtempSync(join(tmpdir(), `${mark}-`));
  try {
    const program = await compile(folder);
    return await interruptible(
      "apago tudo o que criei. Outro Ctrl+C sai já, sem apagar.",
      async (signal) => {
        const account = await connect(key, signal);
        try {
          console.log("Apago o que sobrou de uma execução interrompida.");
          if (!(await account.cleanUp()))
            throw new Error("não consegui apagar tudo, e por isso não comecei as provas");
          let rows: readonly string[];
          let isClean = false;
          try {
            rows = await runProofs(createProofs({ account, program, signal }), samples, signal);
          } finally {
            console.log("Apago tudo o que criei.");
            isClean = await account.cleanUp();
          }
          return { rows, isClean };
        } finally {
          account.close();
        }
      },
    );
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
