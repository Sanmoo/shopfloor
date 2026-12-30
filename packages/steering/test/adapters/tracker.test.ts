import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { controlledClock } from "@factory/shared/controlled-clock";
import { createGitHub } from "@factory/shared/github";
import { openRateLimiter } from "@factory/shared/rate-limiter";
import { expect, test, type TestContext } from "vitest";
import { createTracker } from "../../src/adapters/tracker.ts";
import { temporaryFolder } from "../folder.ts";

type Sample = {
  readonly request: { readonly path: string; readonly body?: { readonly variables: unknown } };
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

type Answers = readonly Partial<Sample>[] | ((query: string) => Partial<Sample>);

/** The adapter over the real access to GitHub, where each request receives the next of these answers, or the one for its query. */
async function trackerFor(t: TestContext, answers: Answers) {
  const folder = await temporaryFolder(t);
  const clock = controlledClock(sentAt);
  const logged: Record<string, unknown>[] = [];
  const log = (entry: Record<string, unknown>) => void logged.push(entry);
  const privateKeyPath = join(folder, "app.pem");
  await writeFile(privateKeyPath, pem, { mode: 0o600 });
  const asked: { readonly path: string; readonly body: unknown }[] = [];
  let tokens = 0;
  const identity: { slug: string | null } = { slug: "factory" };
  const ofApp: Record<string, () => object> = {
    "/app": () => identity,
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
    account: async () => ({ kind: "known", appId: 1, privateKeyPath }),
    async send(url, init) {
      const { pathname: path } = new URL(url);
      const own = ofApp[path];
      if (own) return Response.json(own());
      asked.push({ path, body: JSON.parse((init.body as string | null) ?? "null") });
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
    signal,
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
  expect(asked).toEqual([{ path: request.path, body: null }]);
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
  const { refusal, items } = await tracker.readBatch({ sources: [], nodes, signal });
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
  expect(await tracker.readBatch({ sources: [], nodes: ["I_1", "I_2"], signal })).toEqual({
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
  const first = await tracker.readBatch({ sources, nodes: [], signal });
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
  await tracker.readBatch({ sources: [sources[0]!], nodes: [], signal });
  expect(tokens()).toBe(1);
  await tracker.readBatch({ sources: [sources[1]!], nodes: [], signal });
  expect(tokens()).toBe(2);
});

test("after a refusal of the whole request, another token is asked for before the next one", async (t) => {
  const { tracker, tokens, clock } = await trackerFor(t, [
    { status: 403, body: { message: "Resource not accessible by integration" } },
    { status: 422, body: { message: "Unprocessable" } },
    { body: { data: { s0: repository } } },
  ]);
  const sources = [source];
  expect((await tracker.readBatch({ sources, nodes: [], signal })).refusal).toEqual(nobodyKnows);
  await clock.advance(2 * 60_000);
  expect((await tracker.readBatch({ sources, nodes: [], signal })).refusal).toEqual(nobodyKnows);
  expect(tokens()).toBe(2);
  await clock.advance(2 * 60_000);
  expect((await tracker.readBatch({ sources, nodes: [], signal })).refusal).toBeNull();
  expect(tokens()).toBe(2);
});

test("the part that did not come does not hide the one that did, and the server says when to come back", async (t) => {
  const { tracker } = await trackerFor(t, (query) =>
    query.includes("s0:")
      ? { body: { data: { s0: repository, tickets: Array(100).fill(issue) } } }
      : { status: 503, headers: { "retry-after": "300" }, body: null },
  );
  const nodes = Array.from({ length: 101 }, (_, index) => `I_${index}`);
  const batch = await tracker.readBatch({ sources: [source], nodes, signal });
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
  const batch = await tracker.readBatch({ sources, nodes: [], signal });
  expect(batch.sources.map((came) => came?.issues.length)).toEqual([1, 1]);
  expect(asked[1]?.body).toMatchObject({ variables: { s0: "R_1", l0: ["go"], a0: "one" } });
  expect(asked).toHaveLength(2);
});

test("without the account of the Factory, no ticket is read: nobody knows whose the pull requests are", async (t) => {
  const { tracker, asked, identity, logged } = await trackerFor(t, []);
  identity.slug = null;
  expect(await tracker.readBatch({ sources: [source], nodes: ["I_1"], signal })).toEqual({
    refusal: nobodyKnows,
    sources: [null],
    items: [],
    isQuotaLow: null,
  });
  expect(asked).toEqual([]);
  expect(logged).toEqual([{ code: "github-not-read", reason: "malformed" }]);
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
