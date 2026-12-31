import { Failure } from "./report.ts";

/** The only ones that a script may touch, and whether each one is private. */
const repositories = {
  "shopfloor-acceptance": false,
  "shopfloor-acceptance-definition": true,
} as const;
export type Name = keyof typeof repositories;

export const fullNameOf = (name: Name): string => `Sanmoo/${name}`;

/** The label that asks the Factory for the work, as in the model Definition. */
const admissionLabel = "ready-for-agent";

interface Answer {
  readonly status: number;
  readonly text: string;
}

async function ask(token: string, method: string, path: string, body?: object): Promise<Answer> {
  try {
    const response = await fetch(`https://api.github.com${path}`, {
      method,
      body: body === undefined ? null : JSON.stringify(body),
      // The old name of a repository leads to another one.
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2026-03-10",
      },
    });
    return { status: response.status, text: await response.text() };
  } catch {
    // The cause can carry the headers of the request, and the credential with them.
    throw new Failure(`${method} ${path}: o GitHub não respondeu`);
  }
}

function bodyOf<Body>(request: string, { status, text }: Answer): Body {
  if (status < 200 || status >= 300)
    throw new Failure(`${request}: o GitHub respondeu ${status}`, text);
  return (text === "" ? undefined : JSON.parse(text)) as Body;
}

export type Repository = Awaited<ReturnType<typeof openRepository>>;

/** Whoever has one has already had its name checked, and reaches no other. */
export async function openRepository(name: Name, token: string) {
  const root = `/repos/${fullNameOf(name)}`;
  const call = async <Body>(method: string, path: string, body?: object): Promise<Body> =>
    bodyOf<Body>(`${method} ${root}${path}`, await ask(token, method, `${root}${path}`, body));

  const found = await call<{ full_name: string; private: boolean }>("GET", "");
  if (found.full_name !== fullNameOf(name) || found.private !== repositories[name])
    throw new Failure(`${root} não é o repositório do aceite: nada mudou nele`);

  return {
    call,
    /** Of a pull request, the only act that the REST API does not have. */
    markReady: async (pullRequest: string): Promise<void> => {
      const query =
        "mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { clientMutationId } }";
      const body = { query, variables: { id: pullRequest } };
      const answer = await ask(token, "POST", "/graphql", body);
      const { errors } = bodyOf<{ errors?: unknown }>("promover o PR", answer);
      if (errors !== undefined) throw new Failure("o GitHub não promoveu o PR", answer.text);
    },
    isEmpty: async (): Promise<boolean> =>
      [404, 409].includes((await ask(token, "GET", `${root}/git/ref/heads/main`)).status),
  };
}

const author = { name: "Aceite", email: "nobody@example.invalid", date: "2026-01-01T00:00:00Z" };

/**
 * Makes `main` a single commit, only with these files, and returns it. Without a history, an agent does not find there
 * what another run did. With a fixed date, the same files always give the same commit.
 */
export async function replaceMain(
  { call, isEmpty }: Repository,
  files: ReadonlyMap<string, string>,
): Promise<string> {
  const message = "Ponto de partida do aceite";
  // Only this call works in a repository without any commit.
  if (await isEmpty()) await call("PUT", "/contents/README.md", { message, content: "Cg==" });
  const entries = [...files].map(([path, content]) => ({
    path,
    mode: "100644",
    type: "blob",
    content,
  }));
  const tree = await call<{ sha: string }>("POST", "/git/trees", { tree: entries });
  const content = { message, tree: tree.sha, parents: [], author, committer: author };
  const { sha } = await call<{ sha: string }>("POST", "/git/commits", content);
  await call("PATCH", "/git/refs/heads/main", { sha, force: true });
  return sha;
}

interface Issue {
  readonly number: number;
  readonly labels: readonly unknown[];
  /** Only in one that is a pull request. */
  readonly pull_request?: object;
}

async function listIssues({ call }: Repository, filter: string): Promise<readonly Issue[]> {
  const issues: Issue[] = [];
  for (let page = 1; ; page++) {
    const found = await call<Issue[]>("GET", `/issues?${filter}&per_page=100&page=${page}`);
    issues.push(...found);
    if (found.length < 100) return issues;
  }
}

/** Takes out the labels, and closes the Tickets and the pull requests, of anyone. */
export async function closeEverything(repository: Repository): Promise<void> {
  const open = await listIssues(repository, "state=open");
  const closed = await listIssues(repository, `state=closed&labels=${admissionLabel}`);
  for (const { number, labels } of [...open, ...closed])
    if (labels.length > 0) await repository.call("DELETE", `/issues/${number}/labels`);
  for (const { number, pull_request } of open) {
    const kind = pull_request === undefined ? "issues" : "pulls";
    await repository.call("PATCH", `/${kind}/${number}`, { state: "closed" });
  }
}

/** What a person does in the target. */
export const personIn = ({ call, markReady }: Repository) => ({
  openTicket: async (title: string, body: string): Promise<number> =>
    (await call<{ number: number }>("POST", "/issues", { title, body })).number,
  reopenTicket: (ticket: number) => call("PATCH", `/issues/${ticket}`, { state: "open" }),
  addLabel: (ticket: number) =>
    call("POST", `/issues/${ticket}/labels`, { labels: [admissionLabel] }),
  removeLabel: (ticket: number) => call("DELETE", `/issues/${ticket}/labels/${admissionLabel}`),
  comment: (ticket: number, body: string) => call("POST", `/issues/${ticket}/comments`, { body }),
  /** Also takes it out of draft. */
  merge: async (pullRequest: number): Promise<void> => {
    const path = `/pulls/${pullRequest}`;
    const { draft, node_id } = await call<{ draft: boolean; node_id: string }>("GET", path);
    if (draft) await markReady(node_id);
    await call("PUT", `${path}/merge`, {});
  },
});
