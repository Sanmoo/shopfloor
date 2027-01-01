import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { controlledClock } from "@factory/shared/controlled-clock";
import { createGitHub } from "@factory/shared/github";
import { openRateLimiter } from "@factory/shared/rate-limiter";
import { expect, test, type TestContext } from "vitest";
import { createTracker } from "../../src/adapters/tracker.ts";
import type { Write } from "../../src/application/ports.ts";
import { temporaryFolder } from "../folder.ts";

type Sample = {
  readonly request: {
    readonly method: string;
    readonly path: string;
    readonly body?: { readonly variables: unknown };
  };
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly body: unknown;
};
/** One exchange with the real GitHub. */
const sample = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`../samples/0.1/${name}.json`, import.meta.url), "utf8"),
  ) as Sample;

const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
const pem = key.export({ type: "pkcs8", format: "pem" });
const at = (time: string) => `2026-12-26T${time}.000Z`;
const sentAt = at("10:00:00");
const signal = new AbortController().signal;
const how = { purpose: "periodic", signal } as const;

type Answers = readonly Partial<Sample>[] | ((query: string) => Partial<Sample>);

/** The adapter over the real access to GitHub, where each request receives the next of these answers, or the one for its query. */
async function trackerFor(t: TestContext, answers: Answers) {
  const folder = await temporaryFolder(t);
  const clock = controlledClock(sentAt);
  const logged: Record<string, unknown>[] = [];
  const log = (entry: Record<string, unknown>) => void logged.push(entry);
  const privateKeyPath = join(folder, "app.pem");
  await writeFile(privateKeyPath, pem, { mode: 0o600 });
  const asked: { readonly request: string; readonly path: string; readonly body: unknown }[] = [];
  let tokens = 0;
  const identity: { appId: number; slug: string | null } = { appId: 1, slug: "factory" };
  const ofApp: Record<string, () => object> = {
    "/app": () => ({ slug: identity.slug }),
    "/app/installations": () => [{ id: 1, suspended_at: null }],
    "/app/installations/1/access_tokens": () => ({
      token: `token ${(tokens += 1)}`,
      expires_at: clock.now().add({ hours: 1 }).toString(),
      permissions: {},
    }),
  };
  const github = createGitHub({
    clock,
    limiter: await openRateLimiter({ file: join(folder, "limits.json"), clock, log }),
    account: async () => ({ kind: "known", appId: identity.appId, privateKeyPath }),
    async send(url, init) {
      const { pathname: path, search } = new URL(url);
      const own = ofApp[path];
      if (own) return Response.json(own());
      const request = `${init.method} ${path}${search}`;
      asked.push({ request, path, body: JSON.parse((init.body as string | null) ?? "null") });
      const { query } = Object(asked.at(-1)!.body) as { query: string };
      const {
        status = 200,
        headers = {},
        body,
      } = typeof answers === "function" ? answers(query) : answers[asked.length - 1]!;
      return Response.json(body, { status, headers });
    },
  }).of("steering");
  return {
    tracker: createTracker({ github, log }),
    asked,
    logged,
    clock,
    identity,
    privateKeyPath,
    tokens: () => tokens,
  };
}

const source = { repository: "acme/a", node: "R_1", label: "go" };
const repository = {
  databaseId: 1,
  nameWithOwner: "acme/a",
  hasIssuesEnabled: true,
  issues: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
};
const issue = {
  fullDatabaseId: "7370002250",
  number: 41,
  title: "Title",
  url: "https://github.com/acme/a/issues/41",
  state: "OPEN",
  lastEditedAt: null,
  repository: { databaseId: 1, nameWithOwner: "acme/a" },
  labels: { nodes: [{ name: "go" }] },
  subIssuesSummary: { total: 0 },
  closedByPullRequestsReferences: { nodes: [] },
};

test("real: an identity that no longer exists comes null, and its source comes whole", async (t) => {
  const { body, headers, request } = sample("graphql-missing-identity");
  const { tracker, logged } = await trackerFor(t, [{ body, headers }]);
  const { tickets } = request.body!.variables as { tickets: string[] };
  const batch = await tracker.readBatch({
    sources: [{ repository: "Sanmoo/shopfloor-proofs", node: "R_kgDOWlz__w", label: "x" }],
    nodes: tickets,
    ...how,
  });
  expect(batch).toEqual({
    refusal: null,
    sources: [
      {
        repository: {
          number: 1_516_044_287,
          node: "R_kgDOWlz__w",
          name: "Sanmoo/shopfloor-proofs",
          hasIssues: true,
        },
        issues: [{ node: "I_kwDOWlz__88AAAABt0lBDw", createdAt: "2026-12-29T21:35:13Z" }],
      },
    ],
    items: [{ node: "I_kwDOWlz__88AAAABt0lblA", kind: "missing" }],
    isQuotaLow: false,
  });
  expect(logged).toEqual([]);
});

const gone = { kind: "gone", sentAt };
const nobodyKnows = { kind: "failed", notBefore: null };
test.for<[name: string, number: number, fact: object]>([
  ["issue-transferred", 10, gone],
  ["issue-deleted", 11, gone],
  ["issues-disabled", 12, nobodyKnows],
  ["no-access", 1, nobodyKnows],
])("real: %s", async ([name, number, fact], t) => {
  const { request, ...answer } = sample(name);
  const { tracker, asked } = await trackerFor(t, [answer]);
  const repositoryName = request.path.slice("/repos/".length).split("/issues/")[0]!;
  expect(await tracker.readMissing({ name: repositoryName, number, signal })).toEqual(fact);
  expect(asked).toMatchObject([{ path: request.path, body: null }]);
});

test("what came with an error, or in another form, is only of that ticket, and is told once", async (t) => {
  const missing = { type: "NOT_FOUND", message: "Could not resolve to a node" };
  const tickets = [
    issue,
    { ...issue, labels: null },
    { ...issue, lastEditedAt: null },
    { ...issue, fullDatabaseId: null },
    null,
    { ...issue, state: "PINNED" },
  ];
  const errors = [
    { type: "SERVICE_UNAVAILABLE", path: ["tickets", 2, "lastEditedAt"], message: "try again" },
    { ...missing, path: ["tickets", 4] },
  ];
  const { tracker, logged } = await trackerFor(t, [{ body: { data: { tickets }, errors } }]);
  const nodes = tickets.map((_, index) => `I_${index}`);
  const { refusal, items } = await tracker.readBatch({ sources: [], nodes, ...how });
  expect(refusal).toBeNull();
  expect(items.map(({ kind }) => kind)).toEqual([
    "found",
    "unread",
    "unread",
    "unread",
    "missing",
    "unread",
  ]);
  expect(items[0]).toMatchObject({ issue: "7370002250", sentAt });
  expect(logged).toMatchObject([{ code: "tickets-not-read", nodes: ["I_1", "I_2", "I_3", "I_5"] }]);
});

test.for<[string, unknown]>([
  ["a ticket is missing in the list", { data: { tickets: [issue] } }],
  ["the list is null", { data: { tickets: null } }],
  ["nothing came", { data: null, errors: [{ message: "Something went wrong" }] }],
  [
    "nobody knows what the error is about",
    { data: { tickets: [issue, null] }, errors: [{ message: "Something went wrong" }] },
  ],
])("the answer is worth nothing when %s", async ([, body], t) => {
  const { tracker, logged } = await trackerFor(t, [{ body }]);
  expect(await tracker.readBatch({ sources: [], nodes: ["I_1", "I_2"], ...how })).toEqual({
    refusal: nobodyKnows,
    sources: [],
    items: [],
    isQuotaLow: null,
  });
  expect(logged).toMatchObject([{ code: "github-not-read", status: 200 }]);
});

test("a source that comes null, with an error or in another form does not take the others with it", async (t) => {
  const sources = ["acme/a", "acme/b", "acme/c", "acme/d", "acme/e"].map((name, index) => ({
    ...source,
    repository: name,
    // This one is looked for by the name, and the answer does not say its identity.
    node: index === 3 ? null : `R_${index}`,
  }));
  const data = {
    s0: repository,
    s1: null,
    s2: { ...repository, issues: null },
    s3: repository,
    s4: repository,
  };
  const errors = [
    { type: "NOT_FOUND", path: ["s1"], message: "Could not resolve" },
    { type: "SERVICE_UNAVAILABLE", path: ["s4", "issues"], message: "try again" },
  ];
  const { tracker, tokens, clock, logged } = await trackerFor(t, [
    { body: { data, errors } },
    { body: { data: { s0: repository } } },
    { body: { data: { s0: null } } },
  ]);
  const first = await tracker.readBatch({ sources, nodes: [], ...how });
  expect(first.refusal).toBeNull();
  expect(first.sources.map((came) => came?.repository.node)).toEqual([
    "R_0",
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
  expect(logged.map(({ repository: name }) => name)).toEqual([
    "acme/b",
    "acme/c",
    "acme/d",
    "acme/e",
  ]);

  // The access may be newer than the token: only who needs it gets another one.
  await clock.advance(2 * 60_000);
  await tracker.readBatch({ sources: [sources[0]!], nodes: [], ...how });
  expect(tokens()).toBe(1);
  await tracker.readBatch({ sources: [sources[1]!], nodes: [], ...how });
  expect(tokens()).toBe(2);
});

test("after a refusal of the whole request, another token is asked for before the next one", async (t) => {
  const { tracker, tokens, clock } = await trackerFor(t, [
    { status: 403, body: { message: "Resource not accessible by integration" } },
    { status: 422, body: { message: "Unprocessable" } },
    { body: { data: { s0: repository } } },
  ]);
  const sources = [source];
  expect((await tracker.readBatch({ sources, nodes: [], ...how })).refusal).toEqual(nobodyKnows);
  await clock.advance(2 * 60_000);
  expect((await tracker.readBatch({ sources, nodes: [], ...how })).refusal).toEqual(nobodyKnows);
  expect(tokens()).toBe(2);
  await clock.advance(2 * 60_000);
  expect((await tracker.readBatch({ sources, nodes: [], ...how })).refusal).toBeNull();
  expect(tokens()).toBe(2);
});

test("the part that did not come does not hide the one that did, and the server says when to come back", async (t) => {
  const { tracker } = await trackerFor(t, (query) =>
    query.includes("s0:")
      ? { body: { data: { s0: repository, tickets: Array(100).fill(issue) } } }
      : { status: 503, headers: { "retry-after": "300" }, body: null },
  );
  const nodes = Array.from({ length: 101 }, (_, index) => `I_${index}`);
  const batch = await tracker.readBatch({ sources: [source], nodes, ...how });
  expect(batch.refusal).toEqual({ kind: "failed", notBefore: at("10:05:00") });
  expect(batch.sources[0]?.repository.number).toBe(1);
  expect(batch.items).toHaveLength(100);
});

test("a page of issues that does not come ends the search, with what was found", async (t) => {
  const page = (endCursor: string | null) => ({
    ...repository,
    issues: {
      nodes: [{ id: `after ${endCursor}`, createdAt: sentAt }],
      pageInfo: { hasNextPage: true, endCursor },
    },
  });
  const { tracker, asked } = await trackerFor(t, [
    { body: { data: { s0: page("one"), s1: page(null) } } },
    { body: { data: { s0: null } } },
  ]);
  const sources = [source, { ...source, repository: "acme/b", node: "R_2" }];
  const batch = await tracker.readBatch({ sources, nodes: [], ...how });
  expect(batch.sources.map((came) => came?.issues.length)).toEqual([1, 1]);
  expect(asked[1]?.body).toMatchObject({ variables: { s0: "R_1", l0: ["go"], a0: "one" } });
  expect(asked).toHaveLength(2);
});

test("without the account of the Factory, no ticket is read: nobody knows whose the pull requests are", async (t) => {
  const { tracker, asked, identity, logged } = await trackerFor(t, []);
  identity.slug = null;
  expect(await tracker.readBatch({ sources: [source], nodes: ["I_1"], ...how })).toEqual({
    refusal: nobodyKnows,
    sources: [null],
    items: [],
    isQuotaLow: null,
  });
  expect(asked).toEqual([]);
  expect(logged).toEqual([{ code: "github-not-read", reason: "malformed" }]);
});

test("what keeps a request from leaving goes to the log with what to solve, and a stop does not", async (t) => {
  const { tracker, logged, privateKeyPath } = await trackerFor(t, []);
  await rm(privateKeyPath);
  await tracker.readBatch({ sources: [source], nodes: [], ...how, signal: AbortSignal.abort() });
  expect(logged).toEqual([]);
  await tracker.readBatch({ sources: [source], nodes: [], ...how });
  const reason = expect.stringContaining("app.pem") as string;
  expect(logged).toEqual([{ code: "github-not-read", reason }]);
});

test.for<[string, Partial<Sample>, fact: object]>([
  [
    "a limit",
    { status: 403, headers: { "retry-after": "300" }, body: { message: "Slow down" } },
    { kind: "limited", until: at("10:05:05") },
  ],
  [
    "a refused credential",
    { status: 401, body: { message: "Bad credentials" } },
    { kind: "failed", notBefore: null },
  ],
  [
    "the old name of a repository",
    {
      status: 301,
      body: {
        message: "Moved Permanently",
        url: "https://api.github.com/repositories/70107786/issues/41",
      },
    },
    { kind: "failed", notBefore: null },
  ],
])("%s says nothing of the ticket that is read alone", async ([, answer, fact], t) => {
  const { tracker } = await trackerFor(t, [answer]);
  const asked = { name: "acme/a", number: 41, signal };
  expect(await tracker.readMissing(asked)).toEqual(fact);
});

const place = { name: "Sanmoo/shopfloor-proofs", number: 9 };
const confirm = async () => true;

/** Who wrote the samples. */
const shopfloorApp = 6_456_150;

test("real: a page of comments, with one of the App", async (t) => {
  const { request, ...answer } = sample("comments-page");
  const { tracker, asked, identity, logged } = await trackerFor(t, [answer]);
  identity.appId = shopfloorApp;
  const from = "2026-12-29T21:35:22Z";
  expect(await tracker.readComments({ ...place, number: 8, from, ...how })).toEqual({
    kind: "read",
    comments: [
      {
        id: 8_200_624_493,
        createdAt: "2026-12-29T21:35:22Z",
        updatedAt: "2026-12-29T21:35:22Z",
        author: "shopfloor-acceptance-sanmoo[bot]",
        isOwn: true,
        isPerson: false,
        association: "NONE",
        body: "Comentário do App",
      },
    ],
    hasMore: true,
  });
  const path = request.path.split("?")[0];
  expect(asked.map((one) => one.request)).toEqual([
    `GET ${path}?per_page=100&since=2026-12-29T21%3A35%3A21Z`,
  ]);
  expect(logged).toEqual([]);
});

test("a comment is of the Factory by the number of the App, whatever it says and whatever its name is", async (t) => {
  const { body } = sample("comments-page");
  const [written] = body as [{ user: object; performed_via_github_app: object }];
  const { user, performed_via_github_app: app } = written;
  const marked = { ...written, body: "<!-- factory:claim:aaaaaaaaaaaa w1 -->" };
  const { tracker, identity } = await trackerFor(t, [
    {
      body: [
        marked,
        { ...marked, user: { ...user, login: "its-other-name[bot]" } },
        { ...marked, performed_via_github_app: { ...app, id: 2 } },
        { ...marked, user: { ...user, type: "User" }, performed_via_github_app: null },
        // A person who wrote it through the App.
        { ...marked, user: { ...user, type: "User" } },
      ],
    },
  ]);
  identity.appId = shopfloorApp;
  const page = await tracker.readComments({ ...place, from: null, ...how });
  const comments = page.kind === "read" ? page.comments : [];
  expect(comments.map(({ isOwn }) => isOwn)).toEqual([true, true, false, false, false]);
});

test("a comment says whether a person wrote it, and what GitHub says of them", async (t) => {
  const { body } = sample("comments-page");
  const [written] = body as [object];
  const from = (login: string, type: string) => ({
    ...written,
    user: { login, type },
    author_association: "MEMBER",
  });
  const { tracker } = await trackerFor(t, [
    {
      body: [
        from("ana", "User"),
        from("ana[bot]", "Bot"),
        // An account that was deleted.
        { ...written, user: null, body: null, updated_at: "2026-12-30T08:00:00Z" },
      ],
    },
  ]);
  const page = await tracker.readComments({ ...place, from: null, ...how });
  expect(page).toMatchObject({ kind: "read", hasMore: false });
  const { comments } = page as Extract<typeof page, { kind: "read" }>;
  expect(comments.map(({ isPerson }) => isPerson)).toEqual([true, false, false]);
  expect(comments[0]).toMatchObject({ author: "ana", association: "MEMBER" });
  expect(comments.at(-1)).toMatchObject({
    author: "ghost",
    body: "",
    updatedAt: "2026-12-30T08:00:00Z",
  });
});

const ofAna = { name: "acme/a", login: "ana", purpose: "on-demand", signal } as const;
const mayWrite = (is: boolean) => ({ kind: "read", mayWrite: is });

test.for<[string, login: string, fact: object]>([
  ["access-of-the-owner", "Sanmoo", mayWrite(true)],
  ["access-of-a-stranger", "octocat", mayWrite(false)],
  ["access-of-nobody", "shopfloor-nobody-230-zz", mayWrite(false)],
])("real: %s", async ([name, login, fact], t) => {
  const { request, ...answer } = sample(name);
  const { tracker, asked, logged } = await trackerFor(t, [answer]);
  expect(await tracker.readAccess({ ...ofAna, name: "Sanmoo/shopfloor", login })).toEqual(fact);
  expect(asked.map((one) => one.request)).toEqual([`GET ${request.path}`]);
  expect(logged).toEqual([]);
});

test.for<[string, Partial<Sample>, fact: object]>([
  ["to write", { body: { permission: "write" } }, mayWrite(true)],
  ["to nothing, in a private repository", { body: { permission: "none" } }, mayWrite(false)],
  ["in a strange form", { body: { permission: "push" } }, nobodyKnows],
  ["in the old name of the repository", { status: 301, body: { permission: "read" } }, nobodyKnows],
  [
    "in a repository that the Factory does not reach any more",
    { status: 404, body: { message: "Not Found" } },
    nobodyKnows,
  ],
  [
    "with a limit",
    { status: 403, headers: { "retry-after": "300" }, body: { message: "Slow down" } },
    { kind: "limited", until: at("10:05:05") },
  ],
  ["with an error of the server", { status: 502, body: null }, nobodyKnows],
])("the access of a person: %s", async ([, answer, fact], t) => {
  const { tracker, logged } = await trackerFor(t, [answer]);
  expect(await tracker.readAccess(ofAna)).toEqual(fact);
  // Only who waits without a known end needs the reason.
  expect(logged).toHaveLength(fact === nobodyKnows ? 1 : 0);
});

test("when GitHub does not let the Factory ask for the access, the log says why", async (t) => {
  const message = "This installation has been suspended";
  const { tracker, logged } = await trackerFor(t, [{ status: 403, body: { message } }]);
  expect(await tracker.readAccess(ofAna)).toEqual(nobodyKnows);
  const code = "access-not-read";
  expect(logged).toMatchObject([
    { code, repository: "acme/a", login: "ana", status: 403, message },
  ]);
});

test("real: an issue whose title and body were changed after its label", async (t) => {
  const { request, ...answer } = sample("issue-renamed");
  const { tracker, asked, logged } = await trackerFor(t, [answer]);
  const [node] = (request.body!.variables as { tickets: string[] }).tickets;
  const sanmoo = { author: "Sanmoo", isPerson: true };
  const changed = { ...sanmoo, association: "NONE", at: "2026-12-27T19:47:29Z" };
  expect(await tracker.readIssue({ node: node!, signal })).toMatchObject({
    kind: "read",
    authorship: {
      openedBy: { ...sanmoo, association: "OWNER" },
      changes: [changed, changed],
      labelings: [
        { label: "enhancement", at: "2026-12-27T18:00:17Z" },
        { label: "needs-triage", at: "2026-12-27T18:00:17Z" },
        { label: "ready-for-agent", at: "2026-12-27T18:01:47Z" },
      ],
    },
  });
  // What is asked for is what the sample answers to.
  expect(asked).toMatchObject([{ body: request.body }]);
  expect(logged).toEqual([]);
});

const content = {
  body: "Text",
  author: { __typename: "User", login: "eve" },
  authorAssociation: "NONE",
  createdAt: "2026-12-26T08:00:00Z",
  userContentEdits: { nodes: [] },
  timelineItems: { nodes: [] },
  comments: { totalCount: 1, nodes: [{ fullDatabaseId: "82" }] },
};
const labeled = { __typename: "LabeledEvent", createdAt: "2026-12-26T09:00:00Z" };
test("an issue is read whole, in one request", async (t) => {
  const pullRequest = (number: number, state = "OPEN") => ({
    state,
    url: `https://github.com/acme/a/pull/${number}`,
    author: null,
  });
  // GitHub promises no order.
  const closedByPullRequestsReferences = { nodes: [pullRequest(8), pullRequest(7)] };
  const row = { ...issue, ...content, closedByPullRequestsReferences };
  const nobody = {
    ...issue,
    ...content,
    comments: { totalCount: 0, nodes: [] },
    closedByPullRequestsReferences: { nodes: [pullRequest(7), pullRequest(8, "MERGED")] },
  };
  const { tracker, asked } = await trackerFor(t, [
    { body: { data: { tickets: [row] } } },
    { body: { data: { tickets: [nobody] } } },
  ]);
  const read = { node: "I_1", signal };
  expect(await tracker.readIssue(read)).toMatchObject({
    kind: "read",
    item: {
      sentAt,
      page: { foreignPullRequest: { url: "https://github.com/acme/a/pull/7", isMerged: false } },
    },
    body: "Text",
    comments: 1,
    lastComment: 82,
  });
  expect(asked).toMatchObject([{ body: { variables: { tickets: ["I_1"] } } }]);
  expect(await tracker.readIssue(read)).toMatchObject({
    // Nobody can close this one.
    item: {
      page: { foreignPullRequest: { url: "https://github.com/acme/a/pull/8", isMerged: true } },
    },
    comments: 0,
    lastComment: 0,
  });
});

test.for<[string, unknown]>([
  ["it does not come", null],
  ["it comes in a strange form", { ...issue, ...content, labels: null }],
  ["the text does not come", { ...issue, ...content, body: null }],
  [
    "the newest comment does not come",
    { ...issue, ...content, comments: { totalCount: 1, nodes: [] } },
  ],
  ["the changes of the body do not come", { ...issue, ...content, userContentEdits: null }],
  [
    "the newest change of the body does not come",
    { ...issue, ...content, lastEditedAt: "2026-12-26T09:00:00Z" },
  ],
  ["the labels that were put do not come", { ...issue, ...content, timelineItems: null }],
  [
    "one of them comes without its name",
    { ...issue, ...content, timelineItems: { nodes: [{ ...labeled, label: null }] } },
  ],
  [
    "an instant comes in a form that does not compare with the others",
    { ...issue, ...content, createdAt: "2026-12-26T09:00:00.500Z" },
  ],
])("nobody knows what an issue says when %s", async ([, row], t) => {
  const { tracker } = await trackerFor(t, [{ body: { data: { tickets: [row] } } }]);
  expect(await tracker.readIssue({ node: "I_1", signal })).toEqual(nobodyKnows);
});

test("who deleted the account, or is a program, is told apart from a person", async (t) => {
  const editor = { __typename: "Bot", login: "robot" };
  const createdAt = "2026-12-26T09:00:00Z";
  const nodes = [{ __typename: "RenamedTitleEvent", createdAt, actor: null }];
  const userContentEdits = { nodes: [{ editedAt: createdAt, editor }] };
  const row = {
    ...issue,
    ...content,
    author: null,
    lastEditedAt: createdAt,
    userContentEdits,
  };
  const { tracker } = await trackerFor(t, [
    { body: { data: { tickets: [{ ...row, timelineItems: { nodes } }] } } },
  ]);
  const ghost = { author: "ghost", isPerson: false, association: "NONE" };
  expect(await tracker.readIssue({ node: "I_1", signal })).toMatchObject({
    authorship: {
      openedBy: ghost,
      changes: [
        { ...ghost, author: "robot", at: createdAt },
        { ...ghost, at: createdAt },
      ],
    },
  });
});

test("nobody knows what an issue says without the account of the Factory, or without an answer", async (t) => {
  const { tracker, identity } = await trackerFor(t, [{ status: 502, body: null }]);
  identity.slug = null;
  expect(await tracker.readIssue({ node: "I_1", signal })).toEqual(nobodyKnows);
  identity.slug = "factory";
  expect(await tracker.readIssue({ node: "I_1", signal })).toEqual(nobodyKnows);
});

const label = "github-proofs";
test.for<[string, number, Write, fact: object]>([
  ["comment-created", 9, { kind: "comment", body: "Prova" }, { kind: "accepted" }],
  ["label-removed", 9, { kind: "remove-label", label }, { kind: "accepted" }],
  ["label-absent", 9, { kind: "remove-label", label }, { kind: "accepted" }],
  ["issue-closed", 9, { kind: "close" }, { kind: "accepted" }],
  [
    "archived",
    13,
    { kind: "comment", body: "Prova" },
    { kind: "refused", message: "Repository was archived so is read-only." },
  ],
])("real: %s", async ([name, number, write, fact], t) => {
  const { request, ...answer } = sample(name);
  const { tracker, asked } = await trackerFor(t, [answer]);
  expect(await tracker.send({ ...place, number, write, confirm, signal })).toEqual(fact);
  const { method, path, body = null } = request;
  expect(asked).toEqual([{ request: `${method} ${path}`, path, body }]);
});

test.for<[string, Partial<Sample>, Write, fact: object]>([
  [
    "another name of the repository",
    { status: 307, body: { message: "Temporary Redirect" } },
    { kind: "close" },
    nobodyKnows,
  ],
  [
    "a label in an issue that is not there",
    { status: 404, body: { message: "Not Found" } },
    { kind: "remove-label", label },
    { kind: "refused", message: "Not Found" },
  ],
  [
    "a refusal without a reason",
    { status: 422, body: { message: null } },
    { kind: "close" },
    { kind: "refused", message: "HTTP 422" },
  ],
  [
    "a long refusal in many lines",
    { status: 410, body: { message: `One\n\nTwo${"x".repeat(600)}` } },
    { kind: "close" },
    { kind: "refused", message: `One Two${"x".repeat(493)}` },
  ],
  ["an error of the server", { status: 502, body: null }, { kind: "close" }, { kind: "uncertain" }],
])("what is written, with %s", async ([, answer, write, fact], t) => {
  const { tracker } = await trackerFor(t, [answer]);
  expect(await tracker.send({ ...place, write, confirm, signal })).toEqual(fact);
});

test("without the last answer nothing leaves, and after a refusal another token is asked for", async (t) => {
  const { tracker, asked, tokens, clock } = await trackerFor(t, [
    { status: 403, body: { message: "Resource not accessible by integration" } },
    { status: 201, body: {} },
  ]);
  const write = { kind: "comment", body: "Hi" } as const;
  const refusing = async () => false;
  expect(await tracker.send({ ...place, write, confirm: refusing, signal })).toEqual({
    kind: "withheld",
  });
  expect(asked).toEqual([]);
  expect((await tracker.send({ ...place, write, confirm, signal })).kind).toBe("refused");
  await clock.advance(2 * 60_000);
  expect(tokens()).toBe(1);
  expect((await tracker.send({ ...place, write, confirm, signal })).kind).toBe("accepted");
  expect(tokens()).toBe(2);
  const stopped = AbortSignal.abort();
  expect(await tracker.send({ ...place, write, confirm, signal: stopped })).toEqual(nobodyKnows);
});

test("a name is one step of the address, and one that would lead to another place is not sent", async (t) => {
  const { tracker, asked } = await trackerFor(t, [{ body: [] }]);
  const remove = (name: string) =>
    tracker.send({ ...place, write: { kind: "remove-label", label: name }, confirm, signal });
  await remove("área: api/v2");
  const path = "/repos/Sanmoo/shopfloor-proofs/issues/9/labels/%C3%A1rea%3A%20api%2Fv2";
  expect(asked.map(({ request }) => request)).toEqual([`DELETE ${path}`]);
  // The address without a name removes every label.
  for (const name of [".", "..", ""])
    expect(await remove(name)).toEqual({
      kind: "refused",
      message: "não há como retirar uma label com este nome",
    });
  expect(asked).toHaveLength(1);
});

test.for<[string, Partial<Sample>]>([
  ["is of another form", { body: [{ id: "one" }] }],
  ["is a refusal", { status: 404, body: { message: "Not Found" } }],
  ["does not come", { status: 502, body: null }],
])("a page of comments that %s proves nothing", async ([, answer], t) => {
  const { tracker } = await trackerFor(t, [answer]);
  expect(await tracker.readComments({ ...place, from: null, ...how })).toEqual(nobodyKnows);
});

test("without the account of the Factory, nobody knows whose the comments are", async (t) => {
  const { tracker, asked, identity } = await trackerFor(t, []);
  identity.slug = null;
  expect(await tracker.readComments({ ...place, from: null, ...how })).toEqual(nobodyKnows);
  expect(asked).toEqual([]);
});

const twelve = { node: "R_1", number: 12, before: null, signal };
test("real: an issue by its number, with its comments", async (t) => {
  const { request, body, headers } = sample("numbered-issue");
  const { tracker, asked, logged } = await trackerFor(t, [{ body, headers }]);
  const asking = { ...twelve, node: "R_kgDOWitwUw", number: 48 };
  const owner = { author: "Sanmoo", isPerson: true, association: "OWNER" };
  expect(await tracker.readNumbered(asking)).toEqual({
    kind: "read",
    sentAt,
    repository: 1_512_796_243,
    name: "Sanmoo/shopfloor",
    number: 48,
    title: "O filtro de credenciais não reconhece o token atual do GitHub App",
    state: "closed (completed)",
    url: "https://github.com/Sanmoo/shopfloor/issues/48",
    body: expect.stringMatching(/^## Hoje\n/),
    opener: owner,
    comments: [
      {
        ...owner,
        id: 8_148_296_912,
        createdAt: "2026-12-28T11:10:53Z",
        body: expect.stringMatching(/^Um agente está trabalhando/),
      },
    ],
    total: 1,
    before: null,
  });
  // The sample is of the query that goes out.
  expect(asked.map((one) => one.body)).toEqual([request.body]);
  expect(logged).toEqual([]);
});

test.for<[string, fact: object]>([
  ["numbered-pull-request", { kind: "not-an-issue" }],
  ["numbered-missing", { kind: "missing", name: "Sanmoo/shopfloor" }],
])("real: %s", async ([name, fact], t) => {
  const { body, headers } = sample(name);
  const { tracker, logged } = await trackerFor(t, [{ body, headers }]);
  expect(await tracker.readNumbered(twelve)).toEqual(fact);
  expect(logged).toEqual([]);
});

const found = {
  __typename: "Issue",
  number: 12,
  title: "Title",
  state: "OPEN",
  stateReason: "REOPENED",
  url: "https://github.com/acme/a/issues/12",
  body: "Text",
  repository: { databaseId: 1, nameWithOwner: "acme/a" },
  author: null,
  authorAssociation: "NONE",
  comments: {
    totalCount: 101,
    pageInfo: { hasPreviousPage: true, startCursor: "c1" },
    nodes: [
      {
        fullDatabaseId: "82",
        createdAt: "2026-12-26T09:00:00Z",
        body: "Hi",
        author: { __typename: "Bot", login: "ana" },
        authorAssociation: "MEMBER",
      },
    ],
  },
};
const holding = (item: unknown, change: object = {}) => ({
  source: { nameWithOwner: "acme/a", hasIssuesEnabled: true, item, ...change },
});

test("neither a program nor a deleted account is a person, and the page before is said", async (t) => {
  const { tracker, asked } = await trackerFor(t, [{ body: { data: holding(found) } }]);
  expect(await tracker.readNumbered({ ...twelve, before: "c9" })).toMatchObject({
    state: "open",
    opener: { author: "ghost", isPerson: false },
    comments: [{ author: "ana", isPerson: false }],
    total: 101,
    before: "c1",
  });
  expect(asked).toMatchObject([{ body: { variables: { before: "c9" } } }]);
});

const problemIn = (type: string, ...path: (string | number)[]) => [{ type, path, message: "No" }];
test.for<[string, Partial<Sample>]>([
  ["the source does not come", { body: { data: { source: null } } }],
  ["the source has no Issues", { body: { data: holding(null, { hasIssuesEnabled: false }) } }],
  [
    "the item comes null for another reason",
    { body: { data: holding(null), errors: problemIn("FORBIDDEN", "source", "item") } },
  ],
  [
    "a part of it does not come",
    {
      body: {
        data: holding(found),
        errors: problemIn("NOT_FOUND", "source", "item", "comments", "nodes", 0, "author"),
      },
    },
  ],
  ["it comes in a strange form", { body: { data: holding({ ...found, body: null }) } }],
  ["the answer has another form", { body: { message: "Hi" } }],
  ["GitHub refuses", { status: 403, body: { message: "Resource not accessible" } }],
  ["GitHub fails", { status: 502, body: null }],
])(
  "an item is not read, and nobody says that it does not exist, when %s",
  async ([, answer], t) => {
    const { tracker, logged } = await trackerFor(t, [answer]);
    expect(await tracker.readNumbered(twelve)).toEqual(nobodyKnows);
    expect(logged).toHaveLength(1);
  },
);

test.for<[string, Partial<Sample>, fact: object]>([
  ["issue-transferred", sample("issue-transferred"), { kind: "outside-source" }],
  ["issue-deleted", sample("issue-deleted"), { kind: "not-found" }],
  ["no-access", sample("no-access"), { kind: "not-found" }],
  ["issues-disabled", sample("issues-disabled"), nobodyKnows],
  [
    "of the old name of the repository",
    { status: 301, body: { url: "https://api.github.com/repositories/1/issues/12" } },
    nobodyKnows,
  ],
  ["that is there after all", { status: 200, body: { number: 12 } }, nobodyKnows],
  ["without an answer", { status: 502, body: null }, nobodyKnows],
])("the absence of an item: %s", async ([, { status = 200, body }, fact], t) => {
  const { tracker, asked, logged } = await trackerFor(t, [{ status, body }]);
  expect(await tracker.readAbsence({ name: "acme/a", number: 12, signal })).toEqual(fact);
  expect(asked.map(({ request }) => request)).toEqual(["GET /repos/acme/a/issues/12"]);
  expect(logged).toHaveLength(fact === nobodyKnows ? 1 : 0);
});

test("what an agent no longer waits for is not asked", async (t) => {
  const { tracker, asked } = await trackerFor(t, []);
  const gaveUp = AbortSignal.abort();
  expect(await tracker.readNumbered({ ...twelve, signal: gaveUp })).toEqual(nobodyKnows);
  const place = { name: "acme/a", number: 12, signal: gaveUp };
  expect(await tracker.readAbsence(place)).toEqual(nobodyKnows);
  expect(asked).toEqual([]);
});
