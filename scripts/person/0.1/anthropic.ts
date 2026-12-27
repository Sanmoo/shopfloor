import { spawn } from "node:child_process";
import type { Part } from "../run-parts.ts";
import { areStored, store } from "../secret-store.ts";
import { ask, askSecret, confirm, openPage } from "../terminal.ts";

const writes = ["CLAUDE_CODE_OAUTH_TOKEN"];

/** The first line of a broken token has the form of a whole one. */
const tokenColumns = 120;

export const anthropic: Part = {
  name: "Anthropic",
  writes,
  missing: async () => ((await claude("--version", "ignore")) ? [] : ["o programa `claude`"]),
  isDone: () => areStored(writes),
  run: async () => {
    openPage("https://claude.ai/settings/usage");
    console.log(`
1. Entre com a conta da assinatura que o aceite vai usar.
2. Na seção «Usage credits», deixe o interruptor desligado. É o saldo extra: ligado, o que passa da cota é cobrado.`);
    if (!(await confirm("O saldo extra está desligado?")))
      throw new Error("o saldo extra tem de estar desligado antes de criar o token");
    console.log(`
Agora vou rodar \`claude setup-token\`. Ele abre o navegador, pede a sua autorização e MOSTRA O TOKEN NA TELA: confira
que ninguém a vê e que ela não está sendo gravada. Use a mesma conta. O token vale um ano: anote o mês de renovar.
Deixe a janela larga, com pelo menos ${tokenColumns} colunas, para copiar o token numa linha só.
Não confirmado na documentação: que o token começa com sk-ant-oat e tem 80 caracteres ou mais depois do prefixo. Um
valor sem essa forma não é gravado.`);
    await ask("Enter para continuar");
    if (process.stdout.columns < tokenColumns)
      throw new Error(
        `a janela tem ${process.stdout.columns} colunas, e o token quebraria em duas linhas: deixe-a com pelo menos ${tokenColumns}`,
      );
    try {
      await storeNewToken();
    } finally {
      console.log(
        "O token ficou visível acima. Quando o roteiro terminar, limpe a tela e o histórico do terminal: rode `clear` e apague também o histórico de rolagem.",
      );
    }
  },
};

async function storeNewToken(): Promise<void> {
  const created = await claude("setup-token", "inherit");
  if (!created) throw new Error("`claude setup-token` falhou");
  const token = await askSecret("Cole o token, que começa com sk-ant-oat");
  // The form is not documented, and trying the token would spend quota: this only catches a wrong paste.
  if (!/^sk-ant-oat\d+-[\w-]{80,}$/.test(token))
    throw new Error("o valor não tem a forma do token de `claude setup-token`, e não foi gravado");
  await store({ CLAUDE_CODE_OAUTH_TOKEN: token });
}

function claude(argument: string, stdio: "ignore" | "inherit"): Promise<boolean> {
  return new Promise((resolve) => {
    spawn("claude", [argument], { stdio })
      .on("error", () => {
        resolve(false);
      })
      .on("close", (code) => {
        resolve(code === 0);
      });
  });
}
