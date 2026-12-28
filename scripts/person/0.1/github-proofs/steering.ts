import { gh, owner } from "../../github-cli.ts";
import { passed, type Proof } from "../../proofs.ts";
import { bodyOf, type Reply } from "./github.ts";
import { pullRequestsBatch, ticketsBatch } from "./queries.ts";
import {
  archive,
  disableIssues,
  enableIssues,
  mark,
  otherRepository,
  privateRepository,
  unarchive,
} from "./restore.ts";
import { type Created, dataOf, keepReply, path, type Steps } from "./steps.ts";

interface Author {
  readonly __typename: string;
  readonly login: string;
}

interface Batch {
  readonly s0: { readonly issues: { readonly nodes: readonly { readonly number: number }[] } };
  readonly tickets: readonly {
    readonly number: number;
    readonly labels: { readonly nodes: readonly { readonly name: string }[] };
    readonly subIssuesSummary: { readonly total: number };
    readonly closedByPullRequestsReferences: {
      readonly nodes: readonly { readonly author: Author | null; readonly repository: object }[];
    };
  }[];
}

const noSample = "Fica sem a amostra";

/** The login of an App has the suffix `[bot]` in REST, and not in GraphQL. */
const isApp = (author: Author | null | undefined, slug: string): boolean =>
  author?.__typename === "Bot" && [slug, `${slug}[bot]`].includes(author.login);

export const ticketsAndSources = (steps: Steps): Proof => ({
  name: "O token do App lê o lote num repositório privado, com os PRs ligados e as sub-issues",
  otherwise: "A leitura que falta passa a REST, e o teto volta ao usuário",
  run: async () => {
    const { app, asApp, issue, pullRequest, query, until } = steps;
    const slug = await app.slug();
    const source = await bodyOf<Created>(asApp("GET", path));
    const ticket = await issue("Ticket com PR e sub-issue", [mark]);
    const { id } = await issue("sub-issue");
    await bodyOf(asApp("POST", `${path}/issues/${ticket.number}/sub_issues`, { sub_issue_id: id }));
    await pullRequest("closes", `Closes #${ticket.number}`);

    const missingIn = (reply: Reply): readonly string[] => {
      const { s0, tickets } = dataOf<Batch>(reply);
      const isDiscovered = s0?.issues.nodes.some(({ number }) => number === ticket.number);
      return [...(isDiscovered ? [] : ["a fonte"]), ...missingOf(tickets?.[0], slug)];
    };
    const batch = ticketsBatch([ticket.node_id], [source.node_id], mark);
    const missing = missingIn(
      await until(
        () => query(batch),
        (reply) => missingIn(reply).length === 0,
      ),
    );
    if (missing.length > 0) throw new Error(`o lote não trouxe ${missing.join(", ")}`);
    return passed;
  },
});

function missingOf(ticket: Batch["tickets"][number] | undefined, slug: string): readonly string[] {
  if (!ticket) return ["o Ticket"];
  const [linked] = ticket.closedByPullRequestsReferences.nodes;
  const checks: readonly (readonly [string, boolean])[] = [
    ["a label", ticket.labels.nodes.some(({ name }) => name === mark)],
    ["a sub-issue", ticket.subIssuesSummary.total === 1],
    ["o PR ligado, com o repositório", Boolean(linked?.repository)],
    ["o autor do PR", isApp(linked?.author, slug)],
  ];
  return checks.filter(([, isThere]) => !isThere).map(([what]) => what);
}

export const accountOfTheApp = ({ app, asApp, issue, query }: Steps): Proof => ({
  name: "O comentário do App traz `Bot` e o nome de `self()`, no GraphQL e no REST",
  otherwise: "Muda o reconhecimento da conta",
  run: async () => {
    const slug = await app.slug();
    const { number } = await issue("conta do App");
    const comments = `${path}/issues/${number}/comments`;
    const comment = await bodyOf<Created & { user: { type: string; login: string } }>(
      asApp("POST", comments, { body: "Comentário do App" }),
    );
    // A second one, for the page of the first to have a link to the next.
    await gh([
      "issue",
      "comment",
      String(number),
      "--repo",
      `${owner}/${privateRepository}`,
      "--body",
      "Comentário de uma pessoa",
    ]);
    keepReply("steering/comments-page", await asApp("GET", `${comments}?per_page=1`), 200, "[bot]");

    const { node } = dataOf<{ node: { author: Author | null } }>(
      await query({
        query: `query Comment($id: ID!) {
  rateLimit { cost }
  node(id: $id) { ... on IssueComment { author { __typename login } } }
}`,
        variables: { id: comment.node_id },
      }),
    );
    const { type, login } = comment.user;
    const authors = { GraphQL: node?.author, REST: { __typename: type, login } };
    const found = `${JSON.stringify(authors)}, e \`self()\` dá \`${slug}\``;
    if (!isApp(authors.GraphQL, slug) || !isApp(authors.REST, slug)) throw new Error(found);
    return `${passed}: ${found}`;
  },
});

export const writesOnTicket = ({ asApp, issue }: Steps): Proof => ({
  name: "O App comenta, tira a label e fecha, com `Issues: write`",
  otherwise: "Muda a lista de permissões do guia",
  run: async () => {
    const ticket = `${path}/issues/${(await issue("escritas do App", [mark])).number}`;
    const comment = await asApp("POST", `${ticket}/comments`, { body: "Prova" });
    keepReply("steering/comment-created", comment, 201);
    const removeLabel = () => asApp("DELETE", `${ticket}/labels/${mark}`);
    keepReply("steering/label-removed", await removeLabel(), 200);
    keepReply("steering/label-absent", await removeLabel(), 404, "Label does not exist");
    const closed = await asApp("PATCH", ticket, { state: "closed", state_reason: "completed" });
    keepReply("steering/issue-closed", closed, 200, '"state":"closed"');
    return passed;
  },
});

export const transferred = ({ asApp, issue, until }: Steps): Proof => ({
  name: "Amostra da leitura de uma issue transferida",
  otherwise: noSample,
  run: async () => {
    const { number } = await issue("transferida");
    await gh([
      "issue",
      "transfer",
      String(number),
      `${owner}/${otherRepository}`,
      "--repo",
      `${owner}/${privateRepository}`,
    ]);
    const read = () => asApp("GET", `${path}/issues/${number}`);
    keepReply("steering/issue-transferred", await until(read, has(301)), 301);
    return passed;
  },
});

export const deleted = ({ asApp, issue, query, until }: Steps): Proof => ({
  name: "Amostras de um item que não existe mais, no REST e no GraphQL",
  otherwise: noSample,
  run: async () => {
    const source = await bodyOf<Created>(asApp("GET", path));
    const { number, node_id: gone } = await issue("apagada");
    await gh([
      "issue",
      "delete",
      String(number),
      "--repo",
      `${owner}/${privateRepository}`,
      "--yes",
    ]);
    const read = () => asApp("GET", `${path}/issues/${number}`);
    keepReply("steering/issue-deleted", await until(read, has(410)), 410);

    const steering = await until(
      () => query(ticketsBatch([gone], [source.node_id], mark)),
      ({ body }) => JSON.stringify(body).includes("NOT_FOUND"),
    );
    keepReply("steering/graphql-missing-identity", steering, 200, "NOT_FOUND");
    const engineering = await query(pullRequestsBatch([gone]));
    keepReply("engineering/graphql-missing-item", engineering, 200, "NOT_FOUND");
    return passed;
  },
});

export const issuesDisabled = ({ asApp, during, issue, until }: Steps): Proof => ({
  name: "Amostra da leitura com as Issues desligadas",
  otherwise: noSample,
  run: async () => {
    const { number } = await issue("com as Issues desligadas");
    const read = () => asApp("GET", `${path}/issues/${number}`);
    const reply = await during(disableIssues, () => until(read, has(410)), enableIssues);
    keepReply("steering/issues-disabled", reply, 410);
    return passed;
  },
});

export const noAccess = ({ asApp }: Steps): Proof => ({
  name: "Amostra da leitura num repositório sem acesso",
  otherwise: noSample,
  run: async () => {
    // GitHub answers the same for a private one, and this name may go to a public comment.
    const reply = await asApp("GET", `/repos/${owner}/shopfloor-no-access/issues/1`);
    keepReply("steering/no-access", reply, 404);
    return passed;
  },
});

export const archived = ({ asApp, during, issue, until }: Steps): Proof => ({
  name: "Amostra da escrita recusada num repositório arquivado",
  otherwise: noSample,
  run: async () => {
    const { number } = await issue("em repositório arquivado");
    const write = () => asApp("POST", `${path}/issues/${number}/comments`, { body: "Prova" });
    const reply = await during(archive, () => until(write, has(403)), unarchive);
    keepReply("steering/archived", reply, 403, "archived");
    return passed;
  },
});

const has =
  (status: number) =>
  (reply: Reply): boolean =>
    reply.status === status;
