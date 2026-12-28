import { ask, confirm, openPage } from "../../terminal.ts";
import { passed, type Proof } from "../../proofs.ts";
import { bodyOf, call } from "./github.ts";
import { pullRequestsBatch, type Query, ticketsBatch } from "./queries.ts";
import { appsPage, mark } from "./restore.ts";
import { keep } from "./samples.ts";
import { dataOf, keepPush, path, type Steps } from "./steps.ts";

/** The reference scenarios, with what each cycle reads. */
const scenarios = [
  { name: "e1", tickets: 20, sources: 1, pullRequests: 3 },
  { name: "e2", tickets: 44, sources: 11, pullRequests: 17 },
  { name: "e3", tickets: 110, sources: 25, pullRequests: 50 },
] as const;

const granting = `
Dê ao App a permissão que falta:
1. Settings > Developer settings > GitHub Apps > «Edit», ao lado do App, > «Permissions & events».
2. Em «Repository permissions», mude «Checks» para «Read-only» e salve, no fim da página.
3. Aceite na instalação: Settings > Applications > Installed GitHub Apps > «Configure», ao lado do App, > «Review
   request» > «Accept new permissions».
Não confirmado na documentação: os nomes «Review request» e «Accept new permissions». O pedido também chega por e-mail.`;

export const oneToken = ({ asApp, issue, push, commit, token }: Steps): Proof => ({
  name: "Um token só do App lê, escreve e serve ao `git`",
  otherwise: "A peça muda antes do passo 55, e a decisão volta ao usuário",
  run: async () => {
    const { number } = await issue("um token só");
    const read = await asApp("GET", `${path}/issues/${number}`);
    if (read.status !== 200) throw new Error(`a leitura respondeu ${read.status}`);
    const pushed = await push(token, await commit(), "one-token");
    keepPush("engineering/push-accepted", pushed, "[new branch]");
    return passed;
  },
});

export const cost = ({ asApp, issue, pullRequest, query }: Steps): Proof => ({
  name: "O custo de um lote GraphQL",
  otherwise: "O cálculo do dublê muda, e cada módulo mede de novo os tetos",
  run: async () => {
    const { node_id: source } = await bodyOf<{ node_id: string }>(asApp("GET", path));
    const { node_id: ticket } = await issue("custo do lote");
    const { node_id: change } = await pullRequest("cost", "Prova");

    /** In points for each cycle. The cost comes from the form of the query, so the identities repeat. */
    const measure = async (name: string, batches: readonly Query[]): Promise<number> => {
      let total = 0;
      for (const [index, batch] of batches.entries()) {
        const { rateLimit } = dataOf<{ rateLimit: { cost: number } }>(await query(batch));
        if (rateLimit === undefined) throw new Error("a resposta não traz o custo");
        keep(`shared/${name}-${index + 1}`, { ...batch, cost: rateLimit.cost });
        total += rateLimit.cost;
      }
      return total;
    };
    const measured: string[] = [];
    for (const { name, tickets, sources, pullRequests } of scenarios) {
      const steering = await measure(
        `steering-${name}`,
        pages(tickets, 100, ticket).map((ids, index) =>
          ticketsBatch(ids, index === 0 ? Array<string>(sources).fill(source) : [], mark),
        ),
      );
      const engineering = await measure(
        `engineering-${name}`,
        pages(pullRequests, 25, change).map((ids) => pullRequestsBatch(ids)),
      );
      measured.push(
        `${name.toUpperCase()}: Condução ${steering} e Engenharia ${engineering} pontos por ciclo`,
      );
    }
    return `${measured.join("; ")}. A spec calcula 1, 1 e 4 para Condução`;
  },
});

/** The same identity, in pages of up to `size`. */
const pages = (total: number, size: number, id: string): readonly (readonly string[])[] =>
  Array.from({ length: Math.ceil(total / size) }, (_, index) =>
    Array<string>(Math.min(size, total - index * size)).fill(id),
  );

/** The last one: the person takes the permission back right after it. */
export const newPermission = ({ app, asApp, until }: Steps): Proof => ({
  name: "Uma permissão dada depois de o token sair vale na tentativa seguinte",
  otherwise: "A regra de `permissions()` volta ao usuário",
  run: async () => {
    const checks = `${path}/commits/heads/main/check-runs`;
    const before = await asApp("GET", checks);
    if (before.status !== 403)
      throw new Error(
        `sem a permissão, a leitura dos checks respondeu ${before.status}, e não 403`,
      );

    const isGranted = async (): Promise<boolean> => "checks" in (await app.permissions()).granted;
    openPage(appsPage);
    console.log(granting);
    do await ask("Enter quando tiver aceitado");
    while (
      !(await isGranted()) &&
      (await confirm("A instalação ainda não tem «Checks». Conferir de novo?"))
    );
    if (!(await isGranted())) throw new Error("a permissão não chegou à instalação");

    const old = await asApp("GET", checks);
    const renewed = await app.token();
    const fresh = await until(
      () => call(renewed, "GET", checks),
      ({ status }) => status === 200,
    );
    const found = `com o token antigo, a leitura respondeu ${old.status}; com um novo, ${fresh.status}`;
    if (fresh.status !== 200) throw new Error(found);
    return `${passed}: ${found}`;
  },
});
