import { readFileSync } from "node:fs";
import type { Outcome } from "@factory/shared/command";
import type { GitHub, NotDone, Reply } from "@factory/shared/github";
import { assert, expect, test, vi } from "vitest";
import { createCodeHost } from "../../src/adapters/code-host.ts";
import type { CodeHost } from "../../src/application/ports.ts";

/** One exchange with the real GitHub. */
const sample = (name: string) =>
  JSON.parse(readFileSync(new URL(`../samples/0.1/${name}.json`, import.meta.url), "utf8"));
const token = "marked-token";
const signal = new AbortController().signal;
const confirm = async () => true;

const answered = (status: number, body: unknown): Reply => ({
  kind: "answered",
  sentAt: "2026-12-26T10:00:00.000Z",
  status,
  body,
  next: null,
  quota: null,
});
const inconclusive: Reply = {
  kind: "inconclusive",
  sentAt: "2026-12-26T10:00:00.000Z",
  reason: "timeout",
  status: null,
  retryAt: null,
};
const limited: NotDone = {
  kind: "not-done",
  reason: "limited",
  retryAt: "2026-12-26T10:20:00.000Z",
};
const stopped: NotDone = { kind: "not-done", reason: "aborted", detail: "a parada" };
const unsent: NotDone = { kind: "not-done", reason: "not-sent", detail: "sem rede" };

const place = { databaseId: 777 };
type Answers = {
  readonly graphql?: readonly Reply[];
  readonly rest?: Reply;
  readonly self?: Awaited<ReturnType<GitHub["self"]>>;
  readonly git?: Awaited<ReturnType<GitHub["git"]>>;
  /** How `git push` ends. */
  readonly push?: Outcome;
};

/** The adapter over these answers. The name of the repository leads to the 777. */
function codeHostFor(answers: Answers) {
  const logged: Record<string, unknown>[] = [];
  const replies = [...(answers.graphql ?? [answered(200, { data: { found: place } })])];
  const github = {
    self: async () => answers.self ?? ({ kind: "known", appId: 1, slug: "factory" } as const),
    git: async () => answers.git ?? ({ kind: "ready", env: { TOKEN: token } } as const),
    graphql: vi.fn<GitHub["graphql"]>(async () => replies.shift()!),
    rest: vi.fn<GitHub["rest"]>(async () => answers.rest!),
    permissions: vi.fn<GitHub["permissions"]>(),
  };
  const run = vi.fn<Parameters<typeof createCodeHost>[0]["runGit"]>(async () => answers.push!);
  const codeHost = createCodeHost({
    directory: "/records",
    github,
    log: (entry) => void logged.push(entry),
    runGit: run,
  });
  return { codeHost, github, run, logged };
}

/** What the arguments of the sample ask for. */
function askedIn({ args }: { args: readonly string[] }) {
  const [address, refspec] = args.slice(-2) as [string, string];
  const [commit, branch] = refspec.split(":refs/heads/") as [string, string];
  const expected = args.find((arg) => arg.startsWith("--force-with-lease="))!.split(":")[1]!;
  const name = address.slice("https://github.com/".length, -".git".length);
  const repository = { number: 777, name };
  return { repository, commit, branch, expected: expected || null, confirm, signal };
}

const pushes: [name: string, answer: Awaited<ReturnType<CodeHost["push"]>>][] = [
  ["push-accepted", { kind: "confirmed" }],
  ["push-up-to-date", { kind: "confirmed" }],
  ["push-stale", { kind: "moved" }],
  ["push-workflows", { kind: "workflow-refused", path: ".github/workflows/prova.yml" }],
  [
    "push-workflow-changed-on-target",
    { kind: "workflow-refused", path: ".github/workflows/github-proofs.yml" },
  ],
  ["push-path-taken", { kind: "name-taken", reference: "refs/heads/github-proofs/taken" }],
];
test.for(pushes)("real: %s", async ([name, answer]) => {
  const { args, code, stdout, stderr } = sample(name);
  const push: Outcome = { kind: "exited", code, stdout: Buffer.from(stdout), stderr };
  const { codeHost, run, logged } = codeHostFor({ push });

  expect(await codeHost.push(askedIn({ args }))).toEqual(answer);

  // The command is the one of the sample.
  const [[command]] = run.mock.calls as [Parameters<typeof run>];
  expect(command.args.slice(-args.length)).toEqual(args);
  const cwd = "/records/repositories/777.git";
  expect(command).toMatchObject({ cwd, timeoutSeconds: 240, signal, env: { TOKEN: token } });
  expect(logged).toEqual([]);
});

test("real: push-protection, with the commit and the file, and nothing of the `git` of this machine", async () => {
  const { args, code, stdout, stderr } = sample("push-protection");
  const push: Outcome = { kind: "exited", code, stdout: Buffer.from(stdout), stderr };
  const answer = await codeHostFor({ push }).codeHost.push(askedIn({ args }));

  assert(answer.kind === "refused");
  const lines = answer.message.split("\n");
  expect(lines[0]).toBe("push declined due to repository rule violations");
  expect(lines[1]).toMatch(/^error: GH013: Repository rule violations found for refs\/heads\/\S+$/);
  expect(lines).toContain("         - commit: 001aeaa7c3453835df2efa11a6a6114d99357dbe");
  expect(lines).toContain("           path: credencial-1.txt:1");
  expect(answer.message).not.toMatch(/remote:|failed to push|^\s*$/m);
});

const c1 = "1".repeat(40);
const c2 = "2".repeat(40);
const branch = "factory/42-9f3a1c2e";
const repository = { number: 777, name: "acme/shop" };
const sending = { repository, branch, commit: c1, expected: null, confirm, signal };
const pushed = (line: string, stderr = ""): Outcome => ({
  kind: "exited",
  code: 1,
  stdout: Buffer.from(`To https://github.com/acme/shop.git\n${line}\nDone\n`),
  stderr,
});
const lineOf = (summary: string) => `!\t${c1}:refs/heads/${branch}\t${summary}`;

/** The first question of `git` ends like this. */
const unreachable = (words: string, remote = ""): Outcome => ({
  kind: "exited",
  code: 128,
  stdout: Buffer.from(""),
  stderr: `${remote}fatal: unable to access 'https://github.com/acme/shop.git/': ${words}\n`,
});
const beforeSendingEnds = (status: number, remote: string) =>
  unreachable(`The requested URL returned error: ${status}`, remote);

const uncertain: { what: string; push: Outcome; reason: string }[] = [
  { what: "the deadline", push: { kind: "timed-out" }, reason: "timed-out" },
  { what: "a signal", push: { kind: "killed", signal: "SIGKILL" }, reason: "killed" },
  { what: "the stop of the module", push: { kind: "aborted" }, reason: "aborted" },
  { what: "too many words", push: { kind: "output-too-large" }, reason: "output-too-large" },
  {
    what: "a refusal when the commits were already on the way",
    push: {
      kind: "exited",
      code: 1,
      stdout: Buffer.from("Done\n"),
      stderr:
        "error: RPC failed; HTTP 403 curl 22 The requested URL returned error: 403\nsend-pack: unexpected disconnect while reading sideband packet\nfatal: the remote end hung up unexpectedly\n",
    },
    reason: "code 1",
  },
  {
    what: "the line of another branch",
    push: pushed(`*\t${c1}:refs/heads/other\t[new branch]`),
    reason: "code 1",
  },
  {
    what: "the line of another commit",
    push: pushed(`*\t${c2}:refs/heads/${branch}\t[new branch]`),
    reason: "code 1",
  },
  {
    what: "a line without the report of GitHub",
    push: pushed(lineOf("[remote failure] (remote failed to report status)")),
    reason: "code 1",
  },
  {
    what: "a refusal of this `git`",
    push: pushed(lineOf("[rejected] (atomic push failed)")),
    reason: "code 1",
  },
];
test.for(uncertain)("nobody knows whether it arrived: $what", async ({ push, reason }) => {
  const { codeHost, logged } = codeHostFor({ push });
  expect(await codeHost.push(sending)).toEqual({ kind: "uncertain" });
  const entry = { code: "push-uncertain", repository: "acme/shop", branch, reason };
  expect(logged).toEqual([entry]);
});

test.for<[what: string, push: Outcome, reason: string]>([
  ["the network", unreachable(token), "code 128"],
  ["out of service", beforeSendingEnds(503, "remote: Try again later.\n"), "Try again later."],
  ["too many calls, without a word", beforeSendingEnds(429, ""), "HTTP 429"],
])("the first question of `git` had no answer: nothing was sent (%s)", async (given) => {
  const [, push, reason] = given;
  const { codeHost, logged } = codeHostFor({ push });
  expect(await codeHost.push(sending)).toEqual({ kind: "not-sent" });
  expect(logged).toEqual([{ code: "push-not-sent", repository: "acme/shop", branch, reason }]);
});

test.for([
  "remote: You have exceeded a secondary rate limit. Please wait a few minutes.\n",
  "remote: API rate limit exceeded for installation ID 1.\n",
])(
  "GitHub limits the calls, with the same status as a refusal for good: nothing was sent (%s)",
  async (remote) => {
    const { codeHost, logged } = codeHostFor({ push: beforeSendingEnds(403, remote) });
    expect(await codeHost.push(sending)).toEqual({ kind: "limited" });
    expect(logged).toEqual([]);
  },
);

test("no permission to write, when GitHub does not say it in words", async () => {
  const { codeHost } = codeHostFor({ push: beforeSendingEnds(403, "") });
  expect(await codeHost.push(sending)).toEqual({ kind: "refused", message: "HTTP 403" });
});

test.for([
  "incorrect old value provided",
  "reference already exists",
  `cannot lock ref 'refs/heads/${branch}': reference already exists`,
  `cannot lock ref 'refs/heads/${branch}': is at ${c2} but expected ${c1}`,
  "reference does not exist",
  `cannot lock ref 'refs/heads/${branch}': unable to resolve reference 'refs/heads/${branch}'`,
])("the branch moved while it was being sent: %s", async (reason) => {
  const push = pushed(lineOf(`[remote rejected] (${reason})`));
  expect(await codeHostFor({ push }).codeHost.push(sending)).toEqual({ kind: "moved" });
});

const names: { reason: string; stderr?: string; answer: object }[] = [
  { reason: "refname conflict", answer: { kind: "name-taken", reference: null } },
  {
    reason: "refname conflict",
    stderr: `remote: error: cannot lock ref 'refs/heads/${branch}': 'refs/heads/factory' exists; cannot create 'refs/heads/${branch}'        \n`,
    answer: { kind: "name-taken", reference: "refs/heads/factory" },
  },
  {
    // Nothing has the name: another program was writing there.
    reason: `cannot lock ref 'refs/heads/${branch}': Unable to create 'x.lock': File exists.`,
    answer: {
      kind: "refused",
      message: `cannot lock ref 'refs/heads/${branch}': Unable to create 'x.lock': File exists.`,
    },
  },
];
test.for(names)("the name of the branch: $reason", async ({ reason, stderr, answer }) => {
  const push = pushed(lineOf(`[remote rejected] (${reason})`), stderr);
  expect(await codeHostFor({ push }).codeHost.push(sending)).toEqual(answer);
});

const beforeSending: { what: string; answers: Answers; kind: string; logged?: object[] }[] = [
  { what: "a closed window", answers: { git: limited }, kind: "limited" },
  {
    what: "no token",
    answers: { git: unsent },
    kind: "not-sent",
    logged: [{ code: "github-access-failed", reason: "sem rede" }],
  },
  {
    what: "a name that nobody could look for",
    answers: { graphql: [inconclusive] },
    kind: "not-sent",
    logged: [{ code: "github-not-read", repository: "acme/shop", reason: "timeout" }],
  },
  { what: "a window that closes in that look", answers: { graphql: [limited] }, kind: "limited" },
  {
    what: "a name that leads nowhere",
    answers: { graphql: [answered(200, { data: { found: null } })] },
    kind: "not-sent",
  },
  {
    what: "a name that leads to another repository",
    answers: { graphql: [answered(200, { data: { found: { databaseId: 888 } } })] },
    kind: "other-repository",
  },
];
test.for(beforeSending)("nothing is sent, nor asked: $what", async (given) => {
  const { answers, kind, logged: expected = [] } = given;
  const { codeHost, run, logged } = codeHostFor(answers);
  const asked = vi.fn<typeof confirm>(confirm);
  expect(await codeHost.push({ ...sending, confirm: asked })).toEqual({ kind });
  expect([asked.mock.calls, run.mock.calls]).toEqual([[], []]);
  expect(logged).toEqual(expected);
});

test("the last question comes when all is ready, and a `no` sends nothing", async () => {
  const graphql = Array(2).fill(answered(200, { data: { found: place } }));
  const { codeHost, github, run } = codeHostFor({ graphql, push: { kind: "timed-out" } });
  const no = async () => {
    expect(github.graphql).toHaveBeenCalledOnce();
    return false;
  };
  expect(await codeHost.push({ ...sending, confirm: no })).toEqual({ kind: "withheld" });
  expect(run).not.toHaveBeenCalled();

  // With a `yes`, the command begins before anything else has its turn.
  let hasBegun = false;
  const looks: Promise<void>[] = [];
  const yes = () => {
    const answer = Promise.resolve(true);
    const after = async () => {
      await answer;
      queueMicrotask(() => (hasBegun = run.mock.calls.length > 0));
    };
    looks.push(after());
    return answer;
  };
  await codeHost.push({ ...sending, confirm: yes });
  await Promise.all(looks);
  expect(hasBegun).toBe(true);
});

const found = {
  nameWithOwner: "acme/store",
  ref: { target: { oid: c1 } },
  above0: null,
  below: null,
  pullRequests: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
};
const pullRequest = {
  number: 7,
  id: "PR_7",
  url: "https://github.com/acme/store/pull/7",
  state: "OPEN",
  baseRefName: "main",
  body: "first\r\nsecond",
  isCrossRepository: false,
  author: { __typename: "Bot", login: "factory" },
};
const reading = {
  repository: { number: 777, node: "R_777" },
  branch,
  purpose: "verification",
  signal,
} as const;
const withError = (type: string | null) =>
  answered(200, { data: { found }, errors: [{ message: "x", type }] });

test("the account is the one of the App, with and without `[bot]`, and not one of a person", async () => {
  const authors = [
    { __typename: "Bot", login: "factory" },
    { __typename: "Bot", login: "factory[bot]" },
    { __typename: "User", login: "factory" },
    { __typename: "Bot", login: "factory-two" },
    null,
  ];
  const nodes = authors.map((author) => ({ ...pullRequest, author }));
  const page = { ...found, pullRequests: { ...found.pullRequests, nodes } };
  const { codeHost, github } = codeHostFor({
    graphql: [answered(200, { data: { found: page } })],
  });
  const answer = await codeHost.read({ ...reading, purpose: "reconciliation" });
  expect(github.graphql.mock.calls).toMatchObject([[{ purpose: "reconciliation", signal }]]);
  assert(answer.kind === "read");
  expect(answer.pullRequests.map(({ isByFactory }) => isByFactory)).toEqual([
    true,
    true,
    false,
    false,
    false,
  ]);
  expect(answer.pullRequests[0]).toEqual({
    number: 7,
    node: "PR_7",
    url: "https://github.com/acme/store/pull/7",
    state: "open",
    base: "main",
    firstLine: "first",
    isByFactory: true,
    isFromFork: false,
  });
});

const unread: { what: string; answers: Answers; kind: string; logged?: string[] }[] = [
  {
    what: "real: an item that does not exist",
    answers: { graphql: [answered(200, sample("graphql-missing-item").body)] },
    kind: "no-access",
  },
  {
    what: "a refusal of a part",
    answers: { graphql: [withError("FORBIDDEN")] },
    kind: "no-access",
  },
  { what: "an error in a part", answers: { graphql: [withError(null)] }, kind: "inconclusive" },
  {
    what: "no answer",
    answers: { graphql: [inconclusive] },
    kind: "inconclusive",
    logged: ["github-not-read"],
  },
  { what: "a stop", answers: { graphql: [stopped] }, kind: "inconclusive" },
  { what: "a closed window", answers: { graphql: [limited] }, kind: "limited" },
  {
    what: "a closed window, before the name of the App",
    answers: { self: limited },
    kind: "limited",
  },
  {
    what: "nobody knows the name of the App",
    answers: { self: unsent },
    kind: "inconclusive",
    logged: ["github-not-read"],
  },
  {
    what: "a next page that nobody can ask for",
    answers: {
      graphql: [
        answered(200, {
          data: {
            found: {
              ...found,
              pullRequests: { nodes: [], pageInfo: { hasNextPage: true, endCursor: null } },
            },
          },
        }),
      ],
    },
    kind: "inconclusive",
    logged: ["unexpected-answer"],
  },
];
test.for(unread)("a reading that says nothing: $what", async (given) => {
  const { answers, kind, logged: codes = [] } = given;
  const { codeHost, logged } = codeHostFor(answers);
  expect(await codeHost.read(reading)).toEqual({ kind });
  expect(logged.map(({ code }) => code)).toEqual(codes);
});

const creation = {
  repository,
  branch,
  base: "main",
  title: "T",
  body: "B",
  isDraft: false,
  confirm,
  signal,
};
const creations: { what: string; rest: Reply; answer: object; logged?: string[] }[] = [
  {
    what: "real: created",
    rest: answered(201, sample("pull-request-created").body),
    answer: {
      kind: "created",
      pullRequest: {
        number: 4,
        node: "PR_kwDOWlz__88AAAABbVpx0Q",
        url: "https://github.com/Sanmoo/shopfloor-proofs/pull/4",
      },
    },
  },
  {
    what: "real: there is one",
    rest: answered(422, sample("pull-request-exists").body),
    answer: { kind: "already-exists" },
  },
  {
    what: "a branch that is not there",
    rest: answered(422, {
      message: "Validation Failed",
      errors: [{ resource: "PullRequest", field: "head", code: "invalid" }],
    }),
    answer: { kind: "refused", message: "Validation Failed\nPullRequest head invalid" },
  },
  {
    what: "no permission",
    rest: answered(403, { message: "Resource not accessible by integration" }),
    answer: { kind: "refused", message: "Resource not accessible by integration" },
  },
  {
    what: "a refusal without a text",
    rest: answered(404, null),
    answer: { kind: "refused", message: "HTTP 404" },
  },
  {
    what: "another name",
    rest: answered(307, { message: "Moved" }),
    answer: { kind: "not-sent" },
  },
  {
    what: "created, in a form that nobody expects",
    rest: answered(201, { number: 7 }),
    answer: { kind: "uncertain" },
    logged: ["unexpected-answer"],
  },
  { what: "a closed window", rest: limited, answer: { kind: "limited" } },
  {
    what: "no network",
    rest: unsent,
    answer: { kind: "not-sent" },
    logged: ["github-access-failed"],
  },
  {
    what: "the last question says no",
    rest: { kind: "not-done", reason: "withheld", detail: "x" },
    answer: { kind: "withheld" },
  },
  {
    what: "no answer",
    rest: inconclusive,
    answer: { kind: "uncertain" },
    logged: ["pull-request-uncertain"],
  },
];
test.for(creations)("a pull request: $what", async ({ rest, answer, logged: codes = [] }) => {
  const { codeHost, github, logged } = codeHostFor({ rest });
  expect(await codeHost.createPullRequest(creation)).toEqual(answer);
  expect(github.rest.mock.calls).toEqual([
    [
      {
        purpose: "effect",
        method: "POST",
        path: "/repos/acme/shop/pulls",
        body: { title: "T", body: "B", head: branch, base: "main", draft: false },
        confirm,
        signal,
      },
    ],
  ]);
  expect(logged.map(({ code }) => code)).toEqual(codes);
});

const refusals: {
  what: string;
  answers: Answers;
  act: (codeHost: CodeHost) => Promise<unknown>;
}[] = [
  {
    what: "a reading",
    answers: { graphql: [withError("FORBIDDEN"), answered(200, { data: { found } })] },
    act: (codeHost) => codeHost.read(reading),
  },
  {
    what: "a push",
    answers: {
      graphql: Array(2).fill(answered(200, { data: { found: place } })),
      push: pushed(lineOf("[remote rejected] (declined)")),
    },
    act: (codeHost) => codeHost.push(sending),
  },
  {
    what: "the look at the name",
    answers: { graphql: Array(2).fill(answered(200, { data: { found: null } })) },
    act: (codeHost) => codeHost.push(sending),
  },
  {
    what: "a pull request",
    answers: { rest: answered(403, null) },
    act: (codeHost) => codeHost.createPullRequest(creation),
  },
];
test.for(refusals)(
  "after a refusal, the next request asks for the access of now: $what",
  async (given) => {
    const { codeHost, github } = codeHostFor(given.answers);
    await given.act(codeHost);
    expect(github.permissions).not.toHaveBeenCalled();
    await given.act(codeHost);
    expect(github.permissions).toHaveBeenCalledOnce();
  },
);

const posted = {
  id: "IC_7",
  // As on GitHub: it does not fit in an `Int`.
  fullDatabaseId: "8200613102",
  body: "<!-- factory:status:k3v9x2m7q1ab w1 -->\ntext",
  author: { __typename: "Bot", login: "factory" },
};
const atAcme = { repository: { nameWithOwner: "acme/store" } };
const pageOf = (nodes: readonly object[], endCursor: string | null = null) =>
  answered(200, {
    data: {
      found: {
        ...atAcme,
        comments: { pageInfo: { hasNextPage: endCursor !== null, endCursor }, nodes },
      },
    },
  });
const ofComment = {
  repository: { number: 777, node: "R_777" },
  unit: "w1",
  pullRequest: "PR_7",
  comment: null,
  purpose: "verification",
  signal,
} as const;
const own = { node: "IC_7", number: "8200613102", body: posted.body };

test("the comment that the Factory knows is read by its identity, whatever it says now", async () => {
  const changed = { ...posted, ...atAcme, body: "nada disso" };
  const { codeHost, github } = codeHostFor({
    graphql: [answered(200, { data: { found: changed } })],
  });
  const answer = await codeHost.readComment({ ...ofComment, comment: "IC_7" });
  const linked = { ...own, body: "nada disso" };
  expect(answer).toEqual({ kind: "read", name: "acme/store", linked, others: [] });
  expect(github.graphql.mock.calls).toMatchObject([
    [{ purpose: "verification", variables: { node: "IC_7" }, signal }],
  ]);
});

test("it is no longer there: all the comments of the pull request are looked at, and only the ones of the Factory count", async () => {
  const gone = answered(200, sample("graphql-missing-item").body);
  const others = [
    { ...posted, id: "IC_1", author: { __typename: "User", login: "factory" } },
    { ...posted, id: "IC_2", author: null },
    { ...posted, id: "IC_3", body: "sem a marca" },
    { ...posted, id: "IC_4", body: posted.body.replace(" w1 ", " w2 ") },
  ];
  const last = { ...posted, author: { __typename: "Bot", login: "factory[bot]" } };
  const { codeHost, github } = codeHostFor({
    graphql: [gone, pageOf(others, "c1"), pageOf([last])],
  });
  const answer = await codeHost.readComment({ ...ofComment, comment: "IC_0" });
  expect(answer).toEqual({ kind: "read", name: "acme/store", linked: null, others: [own] });
  expect(github.graphql.mock.calls.map(([{ variables }]) => variables)).toEqual([
    { node: "IC_0" },
    { node: "PR_7", after: null },
    { node: "PR_7", after: "c1" },
  ]);
});

const commentUnread: { what: string; answers: Answers; kind: string }[] = [
  {
    what: "the App no longer sees the repository, and it is not a comment that was deleted",
    answers: { graphql: [1, 2].map(() => answered(200, sample("graphql-missing-item").body)) },
    kind: "no-access",
  },
  { what: "no answer", answers: { graphql: [inconclusive] }, kind: "inconclusive" },
  { what: "a closed window", answers: { graphql: [limited] }, kind: "limited" },
  {
    what: "no answer to the second page",
    answers: {
      graphql: [
        answered(200, sample("graphql-missing-item").body),
        pageOf([posted], "c1"),
        inconclusive,
      ],
    },
    kind: "inconclusive",
  },
];
test.for(commentUnread)("nobody knows which comment is there: $what", async ({ answers, kind }) => {
  const { codeHost } = codeHostFor(answers);
  expect(await codeHost.readComment({ ...ofComment, comment: "IC_0" })).toEqual({ kind });
});

const writing = {
  repository,
  pullRequest: 4,
  comment: null,
  body: "Prova",
  confirm,
  signal,
};
test("real: a comment is created, changed, and no longer there", async () => {
  const [created, edited, deleted, missing] = ["created", "edited", "deleted", "missing"].map(
    (name) => sample(`comment-${name}`),
  );
  const written = { node: created.body.node_id, number: String(created.body.id) };
  const write = async (reply: typeof created, comment: string | null, body: string) => {
    const { codeHost, github } = codeHostFor({ rest: answered(reply.status, reply.body) });
    const answer = await codeHost.writeComment({ ...writing, comment, body });
    const { request } = reply;
    expect(github.rest).toHaveBeenCalledExactlyOnceWith({
      purpose: "effect",
      confirm,
      signal,
      ...request,
      path: request.path.replace("Sanmoo/shopfloor-proofs", repository.name),
    });
    return answer;
  };
  const text = "Prova editada";
  expect(await write(created, null, "Prova")).toEqual({
    kind: "written",
    written: { ...written, body: "Prova" },
  });
  expect(await write(edited, written.number, text)).toEqual({
    kind: "written",
    written: { ...written, body: text },
  });
  // Another look says that somebody deleted it.
  expect(deleted.request.path).toBe(missing.request.path);
  expect(await write(missing, written.number, text)).toEqual({ kind: "not-sent" });
});

const notWritten: { what: string; rest: Reply; answer: object; codes?: string[] }[] = [
  {
    what: "the conversation is locked",
    rest: answered(403, { message: "Unable to create comment because issue is locked." }),
    answer: { kind: "refused", message: "Unable to create comment because issue is locked." },
    codes: ["comment-refused"],
  },
  {
    what: "the pull request is not there for the App",
    rest: answered(404, { message: "Not Found" }),
    answer: { kind: "refused", message: "Not Found" },
    codes: ["comment-refused"],
  },
  {
    what: "the repository has just received another name",
    rest: answered(301, null),
    answer: { kind: "not-sent" },
  },
  {
    what: "it is there, and the answer does not say which",
    rest: answered(201, {}),
    answer: { kind: "uncertain" },
    codes: ["unexpected-answer"],
  },
  {
    what: "no answer",
    rest: inconclusive,
    answer: { kind: "uncertain" },
    codes: ["comment-uncertain"],
  },
  { what: "a closed window", rest: limited, answer: { kind: "limited" } },
  {
    what: "no network",
    rest: unsent,
    answer: { kind: "not-sent" },
    codes: ["github-access-failed"],
  },
];
test.for(notWritten)("the comment is not written: $what", async (given) => {
  const { rest, answer, codes = [] } = given;
  const { codeHost, logged } = codeHostFor({ rest });
  expect(await codeHost.writeComment(writing)).toEqual(answer);
  expect(logged.map(({ code }) => code)).toEqual(codes);
});

test("after a refusal, the next request leaves with another token: the team may have given the permission back", async () => {
  const { codeHost, github } = codeHostFor({
    rest: answered(403, { message: "Resource not accessible by integration" }),
  });
  await codeHost.writeComment(writing);
  expect(github.permissions).not.toHaveBeenCalled();
  await codeHost.writeComment(writing);
  expect(github.permissions).toHaveBeenCalledOnce();
});
