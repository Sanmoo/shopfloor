import { randomBytes } from "node:crypto";
import { owner } from "../../github-cli.ts";
import { passed, type Proof, Refuted } from "../../proofs.ts";
import { acceptanceRepositories, repositoryNames } from "../repositories.ts";
import { saidByGithub } from "./engineering.ts";
import { addressOf, bodyOf, call, type Reply } from "./github.ts";
import type { Query } from "./queries.ts";
import { mark, privateRepository, publicRepository } from "./restore.ts";
import { clean, keep } from "./samples.ts";
import { type Created, isAccepted, lineOf, path, type Steps } from "./steps.ts";

const refute = (expected: string, came: string): never => {
  throw new Refuted(`esperava ${expected}. Veio ${came}`);
};

/** Clean before the cut: a piece of a credential would not be recognized. */
const written = (value: unknown): string => clean(JSON.stringify(value)).slice(0, 300);
const answerOf = ({ status, body }: Reply): string => `${status}: ${written(body)}`;

/** Throws when the answer says nothing about what GitHub does: it is in trouble, or the token no longer serves. */
function expectAnswer(reply: Reply): void {
  const { status, body } = reply;
  const isLimit = status === 429 || (status === 403 && /rate limit/i.test(JSON.stringify(body)));
  if (status === 401 || status >= 500 || isLimit)
    throw new Error(`o GitHub respondeu ${answerOf(reply)}`);
}

/** Keeps the answer, also one that nobody expected: it is what the correction needs. */
function keepAnswer(name: string, reply: Reply): Reply {
  expectAnswer(reply);
  keep(name, reply);
  return reply;
}

interface Problem {
  readonly type?: string;
  readonly path?: readonly (string | number)[];
}

/** What a query found, by alias, and the problems that came with it. */
function foundIn<Data>(reply: Reply): { data: Partial<Data>; errors: readonly Problem[] } {
  expectAnswer(reply);
  const { data, errors = [] } = Object(reply.body) as {
    data?: Partial<Data> | null;
    errors?: readonly Problem[];
  };
  if (!data) throw new Error(`a consulta respondeu ${answerOf(reply)}`);
  return { data, errors };
}

interface Listed {
  readonly total_count: number;
  readonly repositories: readonly { readonly id: number; readonly private: boolean }[];
}

type Named = Readonly<
  Record<string, { readonly databaseId: number; readonly isPrivate: boolean } | null>
>;

/** It is public, and does not have the App. */
const withoutApp = "shopfloor";

async function readRepositories({ asApp, query }: Steps) {
  const list = keepAnswer(
    "engineering/installed-repositories",
    await asApp("GET", "/installation/repositories?per_page=100"),
  );
  const names = [...repositoryNames, withoutApp];
  const asked = names.map(
    (name, index) =>
      `  r${index}: repository(owner: "${owner}", name: "${name}") { databaseId nameWithOwner isArchived isPrivate }`,
  );
  const byName = keepAnswer(
    "engineering/repositories-by-name",
    await query({
      query: `query {\n  rateLimit { cost }\n${asked.join("\n")}\n}`,
      variables: {},
    }),
  );
  const { data, errors } = foundIn<Named>(byName);
  // With another error, a null does not say that GitHub hides it.
  if (errors.some(({ type }) => type !== "NOT_FOUND" && type !== "FORBIDDEN"))
    throw new Error(`a consulta respondeu ${written(errors)}`);
  return {
    list,
    listed: list.status === 200 ? (list.body as Listed) : undefined,
    named: new Map(names.map((name, index) => [name, data[`r${index}`] ?? undefined])),
  };
}

export const installedRepositories = (steps: Steps): Proof => ({
  name: "`GET /installation/repositories`, com o token do App, diz onde ele está instalado",
  otherwise:
    "Em Engenharia, a conferência de uma Definição candidata: como ela sabe onde o App está",
  run: async () => {
    const expected = "200, com o `databaseId`, o `private` e o total certos";
    const { list, listed, named } = await readRepositories(steps);
    if (listed === undefined) return refute(expected, answerOf(list));
    const { repositories, total_count: total } = listed;
    const wrong = Object.entries(acceptanceRepositories).flatMap(([name, visibility]) => {
      const isPrivate = visibility === "PRIVATE";
      const byName = named.get(name);
      if (byName === undefined) return [`${name} não veio na consulta`];
      const one = repositories.find(({ id }) => id === byName.databaseId);
      return [
        ...(one ? [] : [`nenhum \`id\` é o \`databaseId\` de ${name}`]),
        ...(one && one.private !== isPrivate ? [`\`private\` errado em ${name}`] : []),
        ...(byName.isPrivate === isPrivate ? [] : [`\`isPrivate\` errado em ${name}`]),
      ];
    });
    if (total !== repositories.length)
      wrong.push(`\`total_count\` ${total}, com ${repositories.length} repositórios`);
    return wrong.length > 0
      ? refute(expected, wrong.join("; "))
      : `${passed}: ${total} repositórios, com os números do GraphQL`;
  },
});

export const publicWithoutApp = (steps: Steps): Proof => ({
  name: `\`${owner}/${withoutApp}\`, público e sem o App: o GraphQL o traz, e a lista da instalação, não`,
  otherwise:
    "Em Engenharia, a conferência de uma Definição candidata: como ela recusa um alvo público sem o App",
  run: async () => {
    const expected = "o repositório no GraphQL, e não na lista";
    const { list, listed, named } = await readRepositories(steps);
    // Out of an empty list, everything is missing.
    if (!listed?.repositories.length) throw new Error(`a lista respondeu ${answerOf(list)}`);
    const found = named.get(withoutApp);
    if (found === undefined) return refute(expected, "nada no GraphQL");
    if (found.isPrivate) return refute(expected, "o repositório como privado");
    return listed.repositories.some(({ id }) => id === found.databaseId)
      ? refute(expected, "o repositório também na lista")
      : passed;
  },
});

export const branchBelow = ({ asApp, branch, query, until }: Steps): Proof => ({
  name: "A consulta `refs` acha uma branch embaixo de outra, e `prefix` com `name` dá o nome inteiro dela",
  otherwise: "Em Engenharia, a leitura da branch: o nome que ela diz estar no caminho",
  run: async () => {
    await branch("above/below");
    const { node_id: node } = await bodyOf<Created>(asApp("GET", path));
    const above = `refs/heads/${mark}/above/`;
    const asked: Query = {
      query: `query Below($node: ID!, $below: String!) {
  rateLimit { cost }
  found: node(id: $node) { ... on Repository {
    below: refs(refPrefix: $below, first: 1) { nodes { prefix name } }
  } }
}`,
      variables: { node, below: above },
    };
    interface Found {
      readonly found: {
        readonly below: {
          readonly nodes: readonly { readonly prefix: string; readonly name: string }[];
        } | null;
      } | null;
    }
    const first = (reply: Reply) => foundIn<Found>(reply).data.found?.below?.nodes[0];
    const reply = keepAnswer(
      "engineering/branch-below",
      await until(
        () => query(asked),
        (one) => first(one) !== undefined,
      ),
    );
    const { prefix, name } = first(reply) ?? {};
    return `${prefix}${name}` === `${above}below`
      ? `${passed}: \`prefix\` é \`${prefix}\`, e \`name\`, \`${name}\``
      : refute(`\`${above}below\` ao juntar os dois`, answerOf(reply));
  },
});

/** Whether GitHub is who refused. Without it, the network, a limit or a trouble there says nothing. */
const isRefusal = (stderr: string): boolean =>
  !/returned error: (408|429|5)|rate limit/i.test(stderr) &&
  /^remote:|returned error: 4|remote error|did not send all necessary objects|not our ref/m.test(
    stderr,
  );

/** Before any commit leaves. A refusal later on has other words. */
const isDenied = /^fatal: unable to access '.+': The requested URL returned error: 403$/m;

export const pushDenied = ({ app, commit, push }: Steps): Proof => ({
  name: "Um `git push` com um token que só lê Contents recebe um 403 à primeira pergunta do `git`",
  otherwise: "Em Engenharia, a leitura da saída do `git push`: como ela reconhece a recusa",
  run: async () => {
    const expected = "um 403 à primeira pergunta, sem a linha da branch";
    const reader = await app.token({ permissions: { contents: "read" } });
    const pushed = await push(reader, await commit(), "denied");
    const line = lineOf(pushed);
    const said = saidByGithub(pushed);
    if (!isAccepted(pushed) && line === "" && !isRefusal(pushed.stderr))
      throw new Error(`o envio não chegou ao fim: ${pushed.stderr.trim()}`);
    keep("engineering/push-denied", pushed);
    if (isAccepted(pushed)) return refute(expected, "a branch aceita");
    return line === "" && isDenied.test(pushed.stderr)
      ? `${passed}: «${said || "nenhum texto do GitHub"}»`
      : refute(expected, `«${line || pushed.stderr.trim()}»`);
  },
});

export const folderOfPrivateTarget = ({ commit, local, push, token }: Steps): Proof => ({
  name: "Num repositório privado, o App lê só uma pasta: o primeiro `fetch`, com filtro, traz a lista de arquivos, e o segundo, com `--refetch`, os da pasta",
  otherwise:
    "Em Engenharia, a conferência de uma Definição candidata: como ela lê `.factory/` de um alvo privado",
  run: async () => {
    const content = "Dentro da pasta\n";
    const inside = await commit(".factory/prova.txt", content);
    const tip = await local.commit(inside, "fora.txt", "Fora da pasta\n");
    const pushed = await push(token, tip, "target");
    if (!isAccepted(pushed)) throw new Error(`o \`git push\` falhou: ${pushed.stderr.trim()}`);

    // Another repository: the one of the proofs already has every file.
    await local.git(["init", "--quiet", "--bare", "target.git"]);
    const git = (...args: readonly string[]) => local.git(["-C", "target.git", ...args]);
    const fetch = async (which: string, ...args: readonly string[]): Promise<void> => {
      const { code, stderr } = await local.runGit(
        ["-C", "target.git", "fetch", "--quiet", "--no-tags", ...args],
        token,
      );
      if (code === 0) return;
      if (isRefusal(stderr)) refute(`o ${which} \`fetch\` aceito`, `«${stderr.trim()}»`);
      throw new Error(`o ${which} \`fetch\` não chegou ao fim: ${stderr.trim()}`);
    };
    /** What is already here. To ask for one that is missing would make \`git\` bring it. */
    const contents = async (): Promise<readonly string[]> =>
      (await git("cat-file", "--batch-all-objects", "--batch-check=%(objecttype) %(objectname)"))
        .split("\n")
        .flatMap((line) => /^blob (.+)$/.exec(line)?.[1] ?? []);

    const address = addressOf(privateRepository);
    const candidate = "refs/heads/candidate";
    const source = `+refs/heads/${mark}/target:${candidate}`;
    await fetch("primeiro", "--depth=1", "--filter=blob:none", address, source);
    const early = await contents();
    if (early.length > 0)
      return refute("só a lista, no primeiro `fetch`", `também ${early.length} conteúdos`);
    const listed = await git("ls-tree", "-r", "--object-only", candidate, "--", ".factory");

    await fetch("segundo", "--refetch", address, listed);
    const brought = await contents();
    if (brought.join() !== listed)
      return refute("só o arquivo da pasta, no segundo `fetch`", `${brought.length} conteúdos`);
    return (await git("cat-file", "blob", listed)) === content.trim()
      ? `${passed}: nenhum conteúdo no primeiro \`fetch\`, e só o da pasta no segundo`
      : refute("o conteúdo que foi enviado", "outro");
  },
});

export const accessOfAccounts = ({ asApp }: Steps): Proof => ({
  name: "Com o token do App, a permissão de uma conta no repositório: `admin` para o dono, e 404 para a que não existe",
  otherwise: "Em Condução, a captura do Pedido: como ela sabe quem é do time",
  run: async () => {
    const accessOf = (login: string) => asApp("GET", `${path}/collaborators/${login}/permission`);
    const ofOwner = keepAnswer("steering/access-of-the-owner", await accessOf(owner));
    const { permission } = Object(ofOwner.body) as { permission?: string };
    if (ofOwner.status !== 200 || permission !== "admin")
      return refute("200, com `admin`, para o dono", answerOf(ofOwner));

    // Nobody has this name: it was drawn now.
    const nobody = `nobody-${randomBytes(8).toString("hex")}`;
    const ofNobody = keepAnswer("steering/access-of-nobody", await accessOf(nobody));
    const { message } = Object(ofNobody.body) as { message?: string };
    return ofNobody.status === 404 && message?.endsWith(" is not a user")
      ? passed
      : refute("404, com `is not a user`, para a que não existe", answerOf(ofNobody));
  },
});

/** What Steering asks for each Ticket in every cycle. */
const ticketBatch = (ticket: string): Query => ({
  query: `query Batch($tickets: [ID!]!) {
  rateLimit { cost }
  tickets: nodes(ids: $tickets) { ...Ticket }
}
fragment Ticket on Issue {
  id fullDatabaseId number title url state lastEditedAt
  repository { databaseId nameWithOwner }
  labels(first: 100) { nodes { name } }
  subIssuesSummary { total }
  closedByPullRequestsReferences(first: 10, includeClosedPrs: true) {
    nodes {
      state
      url
      author { __typename login }
      repository { databaseId nameWithOwner }
    }
  }
}`,
  variables: { tickets: [ticket] },
});

interface Batch {
  readonly tickets: readonly ({
    readonly closedByPullRequestsReferences: { readonly nodes: readonly unknown[] | null } | null;
  } | null)[];
}

export const pullRequestOutOfReach = (steps: Steps): Proof => ({
  name: "No lote de Condução, um PR ligado que o token não alcança some da lista, e o Ticket vem inteiro",
  otherwise:
    "Em Condução, a leitura do lote, como diz o resultado: sem isso, o Ticket ficaria sem conclusão para sempre",
  run: async () => {
    const { app, asApp, person, pullRequest, query, until } = steps;
    const ticket = await bodyOf<Created>(
      asApp("POST", `/repos/${owner}/${publicRepository}/issues`, {
        title: `${mark}: Ticket com um PR fora do alcance`,
      }),
    );
    await pullRequest("out-of-reach", `Closes ${owner}/${publicRepository}#${ticket.number}`);

    const batch = ticketBatch(ticket.node_id);
    const linkedIn = (reply: Reply) =>
      foundIn<Batch>(reply).data.tickets?.[0]?.closedByPullRequestsReferences?.nodes;
    const isLinked = (reply: Reply) => Boolean(linkedIn(reply)?.[0]);
    if (!isLinked(await until(() => call(person, "POST", "/graphql", batch), isLinked)))
      return "não consegui provocar: nem para o dono o GitHub mostra o PR ligado ao Ticket";
    // Otherwise, the list without it could be a late copy, and not the reach of the token.
    if (!isLinked(await query(batch)))
      throw new Error("o App, com o alcance inteiro, ainda não vê o PR que o dono já vê");

    const near = await app.token({ repositories: [publicRepository] });
    const reply = keepAnswer(
      "steering/pull-request-out-of-reach",
      await call(near, "POST", "/graphql", batch),
    );
    const expected = "a lista sem o PR, e nenhum erro";
    const { errors } = foundIn<Batch>(reply);
    const linked = linkedIn(reply);
    // Today the reading of Steering refuses a list with a null, and a Ticket with any error.
    const isOfNull = ({ path: at = [] }: Problem): boolean =>
      at.slice(0, 4).join() === "tickets,0,closedByPullRequestsReferences,nodes" &&
      linked?.[Number(at[4])] === null;
    if (!linked || !errors.every(isOfNull))
      return refute(
        expected,
        `um Ticket que não dá para ler: ${written(errors.length > 0 ? errors : reply.body)}. Ignorar o PR não basta, e a decisão volta ao usuário`,
      );
    if (errors.length > 0)
      return refute(
        expected,
        `o PR nulo, com erro no caminho dele: ${written(errors)}. A leitura tem de ignorar o PR nulo e também o erro que está no caminho dele`,
      );
    if (linked.includes(null))
      return refute(
        expected,
        "o PR nulo, sem `errors`. A leitura tem de ignorar um PR nulo na lista",
      );
    return linked.length > 0
      ? refute(expected, `o PR inteiro, que o token não devia alcançar: ${written(linked)}`)
      : `${passed}: o PR some da lista, sem \`errors\``;
  },
});
