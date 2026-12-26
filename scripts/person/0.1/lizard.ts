import { type Fetch, request } from "../request.ts";
import type { Part } from "../run-parts.ts";
import { areStored, store } from "../secret-store.ts";
import type { Terminal } from "../terminal.ts";

const writes = ["LIZARD_API_KEY"];

const instructions = `
1. Entre com o GitHub ou o Google, ou crie a conta.
2. Em Settings > Billing, comece o plano Pro, de US$ 19 por mês, o menor pago. Ele é cobrado todo mês até você
   cancelar, e o uso acima do incluído é cobrado à parte: não há teto de gasto. Uma conta nova começa por um teste de
   7 dias, com limites menores: para já valer o plano pago, escolha «Start Pro now».
3. Crie um projeto só para o aceite, com o nome shopfloor-acceptance.
4. Em Settings > API keys, crie uma chave limitada a esse projeto e copie-a: ela só aparece uma vez.
Não confirmado na documentação: o botão que cria o projeto, e se essa página deixa limitar a chave a um projeto. A
documentação só confirma o limite pela CLI: \`lizard keys create <nome> --project <projeto>\`.`;

export function lizard(terminal: Terminal, fetch: Fetch): Part {
  return {
    name: "Lizard",
    writes,
    missing: () => Promise.resolve([]),
    isDone: () => areStored(writes),
    run: async () => {
      terminal.open("https://lizard.build/login");
      terminal.say(instructions);
      const key = await terminal.askSecret("Cole a chave, que começa com liz_");
      const account = await request(fetch, "https://lizard.build/api/auth/me", {
        headers: { "X-API-Key": key },
      });
      if (account.status !== 200 || account.body === undefined)
        throw new Error(`a Lizard respondeu ${account.status} à chave, que não foi gravada`);
      terminal.say(reachOf(account.body));
      await store({ LIZARD_API_KEY: key });
    },
  };
}

/** A scope that is not one project, such as a workspace, reaches every project inside it. */
function reachOf(account: unknown): string {
  const { scoped, scopes = [] } = account as {
    scoped?: boolean;
    scopes?: readonly { type: string; name: string }[];
  };
  if (scoped !== true)
    return "Atenção: esta chave não é limitada a um projeto, e alcança a conta inteira.";
  const reached = scopes.map(({ type, name }) => `${type} ${name}`).join(", ") || "não sei o quê";
  if (scopes.length === 1 && scopes[0]?.type === "project")
    return `A chave alcança ${reached}. Confira que é o projeto do aceite.`;
  return `Atenção: esta chave não é limitada a um só projeto. Ela alcança ${reached}.`;
}
