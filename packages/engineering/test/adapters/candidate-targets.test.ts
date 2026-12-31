import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { type Outcome, runGit } from "@factory/shared/command";
import type { GitHub, NotDone, Reply } from "@factory/shared/github";
import { assert, expect, test, type TestContext, vi } from "vitest";
import { createCandidateTargets } from "../../src/adapters/candidate-targets.ts";
import type { CandidateTargets } from "../../src/application/ports.ts";
import { programOf } from "../e2e/engineering.ts";
import { temporaryFolder } from "../folder.ts";
import { commitOnly, git } from "../git.ts";

const known = { kind: "known", permissions: { contents: "write" } } as const;
const answered = (body: unknown, status = 200): Reply => ({
  kind: "answered",
  sentAt: "",
  status,
  body,
  next: null,
  quota: null,
});
const dropped: Reply = {
  kind: "inconclusive",
  sentAt: "",
  reason: "network",
  status: null,
  retryAt: null,
};
const never = AbortSignal.any([]);

function targetsWith({
  permissions = known,
  reply = answered(null),
  pages = [],
  incoming = "",
  run = runGit,
}: {
  permissions?: Awaited<ReturnType<GitHub["permissions"]>>;
  reply?: Reply;
  /** Of the repositories where the App is. */
  pages?: Reply[];
  incoming?: string;
  run?: typeof runGit;
}) {
  const logged: Record<string, unknown>[] = [];
  const github = {
    permissions: async () => permissions,
    graphql: vi.fn<GitHub["graphql"]>(async () => reply),
    rest: vi.fn<GitHub["rest"]>(async () => pages.shift()!),
    git: async () =>
      permissions.kind === "known" ? { kind: "ready" as const, env: {} } : permissions,
  };
  const log = (entry: Record<string, unknown>) => void logged.push(entry);
  const targets = createCandidateTargets({ incoming, github, log, runGit: run });
  return { github, logged, targets };
}

const asked = [
  { repository: "acme/shop", branch: "main" },
  { repository: "acme/api", branch: "main" },
];
const shop = {
  databaseId: 777,
  nameWithOwner: "acme/shop",
  isArchived: false,
  isPrivate: true,
  ref: { id: "R" },
};
const api = {
  ...shop,
  databaseId: 778,
  nameWithOwner: "acme/renamed",
  isArchived: true,
  ref: null,
};
const foundShop = {
  kind: "found",
  name: "acme/shop",
  isArchived: false,
  hasApp: true,
  hasBranch: true,
};
const foundApi = { ...foundShop, name: "acme/renamed", isArchived: true, hasBranch: false };
const missing = { kind: "missing" };
const silent = { kind: "silent" };
/** What GitHub says when the organization only takes some addresses. */
const message =
  "Although you appear to have the correct authorization credentials, the `acme` organization has an IP allow list enabled, and your IP address is not permitted to access this resource.";
const denied = {
  kind: "refused",
  reason: `O GitHub respondeu: \`${message.replaceAll("`", "")}\`.`,
};
const errorAt = (path: unknown, type?: unknown) => ({ message, path, type });

test.each<[string, unknown, unknown[], number, number?]>([
  ["both", { data: { r0: shop, r1: api } }, [foundShop, foundApi], 0],
  [
    "one that GitHub does not find",
    { data: { r0: null, r1: api }, errors: [errorAt(["r0"], "NOT_FOUND")] },
    [missing, foundApi],
    0,
  ],
  ["one that is only empty", { data: { r0: null, r1: api } }, [missing, foundApi], 0],
  [
    "one that is there, and that GitHub does not open to this machine",
    { data: { r0: null, r1: api }, errors: [errorAt(["r0"], "FORBIDDEN")] },
    [denied, foundApi],
    1,
  ],
  [
    "one that GitHub denies without a word",
    { data: { r0: null, r1: api }, errors: [{ path: ["r0"], type: "FORBIDDEN" }] },
    [silent, foundApi],
    1,
  ],
  [
    "one that GitHub could not read",
    { data: { r0: null, r1: api }, errors: [errorAt(["r0"], 7)] },
    [silent, foundApi],
    1,
  ],
  [
    "a branch that the App may not see",
    { data: { r0: shop, r1: api }, errors: [errorAt(["r0", "ref"], "FORBIDDEN")] },
    [denied, foundApi],
    1,
  ],
  ["one in another form", { data: { r0: { ...shop, ref: 1 }, r1: api } }, [silent, foundApi], 1],
  ["one that did not come", { data: { r1: api } }, [silent, foundApi], 1],
  [
    "a name that would lead to another address",
    { data: { r0: { ...shop, nameWithOwner: "acme/shop/../x" }, r1: api } },
    [silent, foundApi],
    1,
  ],
  [
    "an error of nobody knows what",
    { data: { r0: null, r1: null }, errors: [{ message: "x", type: "NOT_FOUND" }] },
    [silent, silent],
    1,
  ],
  ["a refusal of the whole query", { message }, [denied, denied], 1, 403],
  ["a refusal without a word", null, [silent, silent], 1, 403],
  ["a failure of GitHub", { message }, [silent, silent], 1, 502],
])(
  "what GitHub says of each repository: %s",
  async (_, body, repositories, lines, status = 200) => {
    const { github, targets, logged } = targetsWith({ reply: answered(body, status) });
    expect(await targets.look(asked, never)).toEqual({
      permissions: known.permissions,
      repositories,
    });
    expect(github.rest).not.toHaveBeenCalled();
    expect(logged.map(({ code }) => code)).toEqual(Array(lines).fill("unexpected-answer"));
  },
);

const pageOf = (total: number, ids: number[], next: string | null = null): Reply => {
  const repositories = ids.map((id) => ({ id }));
  return { ...answered({ total_count: total, repositories }), next } as Reply;
};
const second = "/installation/repositories?per_page=100&page=2";
const closed = { reason: "limited", retryAt: "2026-12-26T10:07:00.000Z" } as const;
test.each<[string, Reply[], unknown]>([
  ["in the second page", [pageOf(3, [1, 2], second), pageOf(3, [777])], true],
  ["in the first page, and nobody asks for the second", [pageOf(3, [1, 777], second)], true],
  ["in none", [pageOf(3, [1, 2], second), pageOf(3, [778])], false],
  ["in none, and there are more than the ones that came", [pageOf(3, [1, 2])], silent],
  ["GitHub refuses", [answered({ message }, 403)], denied],
  [
    "one goes away after the first page, and the one of the target crosses to it",
    [pageOf(4, [1, 2], second), pageOf(3, [778])],
    silent,
  ],
  [
    "the limit in the second page",
    [pageOf(3, [1], second), { kind: "not-done", ...closed }],
    { kind: "limited", retryAt: closed.retryAt },
  ],
  ["the connection drops", [dropped], silent],
])("where the App is, for a public repository: %s", async (_, pages, hasApp) => {
  const reply = answered({ data: { r0: { ...shop, isPrivate: false }, r1: api } });
  const { github, targets } = targetsWith({ reply, pages });
  const { repositories } = await targets.look(asked, never);
  expect(repositories).toEqual([{ ...foundShop, hasApp }, foundApi]);
  expect(pages).toEqual([]);
  const paths = github.rest.mock.calls.map(([{ path }]) => path);
  expect(paths).toEqual(["/installation/repositories?per_page=100", second].slice(0, paths.length));
});

const retryAt = "2026-12-26T10:07:00.000Z";
const notDone = (reason: "token-unavailable" | "aborted", detail: string): NotDone => ({
  kind: "not-done",
  reason,
  detail,
});
test.each<[string, NotDone, unknown]>([
  ["limited", { kind: "not-done", reason: "limited", retryAt }, { kind: "limited", retryAt }],
  [
    "without a token",
    notDone("token-unavailable", "O GitHub não emitiu o token. A Factory tenta de novo."),
    { kind: "refused", reason: "O GitHub não emitiu o token." },
  ],
  ["aborted", notDone("aborted", "x"), silent],
])("GitHub does not get to answer: %s", async (_, reply, why) => {
  const query = await targetsWith({ reply }).targets.look(asked, never);
  expect(query).toEqual({ permissions: known.permissions, repositories: [why, why] });

  const { github, targets } = targetsWith({ permissions: reply });
  expect(await targets.look(asked, never)).toEqual({ permissions: null, repositories: [why, why] });
  expect(github.graphql).not.toHaveBeenCalled();
  const from = { name: "acme/shop", branch: "main", folder: ".factory", signal: never };
  expect(await targets.readFolder(from)).toEqual(why);
});

test("a connection that drops in the query, and a signal that came before everything", async () => {
  const { targets } = targetsWith({ reply: dropped });
  const repositories = [silent, silent];
  expect(await targets.look(asked, never)).toEqual({
    permissions: known.permissions,
    repositories,
  });
  const signal = AbortSignal.abort();
  expect(await targets.look(asked, signal)).toEqual({ permissions: null, repositories });
  const from = { name: "acme/shop", branch: "main", folder: ".factory", signal };
  expect(await targets.readFolder(from)).toEqual(silent);
});

type Seen = Awaited<ReturnType<CandidateTargets["look"] | CandidateTargets["readFolder"]>>;
test.each(["permissions", "graphql", "rest", "git"] as const)(
  "an answer of `%s` that does not come ends with the signal",
  async (what) => {
    const over = new AbortController();
    const reply = answered({ data: { r0: { ...shop, isPrivate: false }, r1: api } });
    const { github, targets } = targetsWith({ reply });
    // Only two of them take a signal, and then they end by it.
    const hang = vi.fn<(request?: { signal?: AbortSignal }) => Promise<Reply>>(async (request) => {
      const { promise, resolve } = Promise.withResolvers<Reply>();
      request?.signal?.addEventListener("abort", () => resolve(dropped));
      return await promise;
    });
    Object.assign(github, { [what]: hang });
    const from = { name: "acme/shop", branch: "main", folder: ".factory", signal: over.signal };
    const answer: Promise<Seen> =
      what === "git" ? targets.readFolder(from) : targets.look(asked, over.signal);
    while (hang.mock.calls.length === 0) await setImmediate();
    over.abort();
    const seen = await answer;
    const first = "repositories" in seen ? seen.repositories[0] : seen;
    expect(first).toEqual(what === "rest" ? { ...foundShop, hasApp: silent } : silent);
  },
);

/** The size of each content in a repository, without bringing the ones that are missing. */
async function contentsIn(cwd: string): Promise<string[]> {
  const all = ["cat-file", "--batch-all-objects", "--batch-check=%(objecttype) %(objectsize)"];
  const objects = (await git(cwd, all)).split("\n");
  return objects.filter((object) => object.startsWith("blob ")).toSorted();
}
const dockerfile = { path: "Dockerfile", content: Buffer.from("FROM x\n"), executable: false };

/** Every address leads to a repository with two branches. `files`: of the tip of `main`. `instead`: what `git` answers, by the program or by the option. */
async function transferFor(
  t: TestContext,
  {
    branch = "main",
    files = { ".factory/Dockerfile": "FROM x\n" },
    instead = {},
  }: {
    branch?: string;
    files?: Parameters<typeof commitOnly>[2];
    instead?: Record<string, Outcome>;
  },
) {
  const folder = await temporaryFolder(t);
  const [remote, incoming] = [join(folder, "remote"), join(folder, "incoming")];
  await Promise.all([remote, incoming].map((path) => mkdir(path)));
  await git(remote, ["init", "--quiet", "--bare"]);
  await git(remote, ["config", "uploadpack.allowFilter", "true"]);
  await commitOnly(remote, "refs/heads/main", { "old.txt": "x" });
  const tip = await commitOnly(remote, "refs/heads/main", files);
  await git(remote, ["update-ref", "refs/tags/v1", tip]);
  await commitOnly(remote, "refs/heads/a/b", { "code.txt": "x" });
  /** The history and the contents, before each list. */
  const came: { history: string; contents: string[] }[] = [];
  const run = vi.fn<typeof runGit>(async (command) => {
    const program = String(programOf(command));
    if (program === "ls-tree") {
      const history = await git(command.cwd, ["log", "--all", "--format=%D"]);
      came.push({ history, contents: await contentsIn(command.cwd) });
    }
    const address = (arg: string) => (arg.startsWith("https://") ? `file://${remote}` : arg);
    const option = command.args.find((arg) => arg in instead) ?? program;
    return instead[option] ?? (await runGit({ ...command, args: command.args.map(address) }));
  });
  const { targets, logged } = targetsWith({ incoming, run });
  const from = { name: "acme/shop", branch, folder: ".factory", signal: never };
  const read = await targets.readFolder(from);
  expect(await readdir(incoming)).toEqual([]);
  const fetches = run.mock.calls.filter(([command]) => programOf(command) === "fetch").length;
  return { read, run, logged, came, fetches };
}

test("the names come from nothing but the tip, and then, in one transfer, the contents of the folder alone", async (t) => {
  const { read, run, came, fetches } = await transferFor(t, {
    files: {
      "large.bin": "x".repeat(1_000_000),
      ".factory/Dockerfile": "FROM x\n",
      ".factory/copy": "FROM x\n",
      ".factory/link": { link: "../large.bin" },
      ".factory/module": { submodule: "1".repeat(40) },
    },
  });
  const files = [
    dockerfile,
    { ...dockerfile, path: "copy" },
    { path: "link", content: null, executable: false },
    { path: "module", content: null, executable: false },
  ];
  expect(read).toEqual({ kind: "read", files });
  expect(fetches).toBe(2);
  const history = "grafted, candidate";
  expect(came).toEqual([
    { history, contents: [] },
    { history, contents: ["blob 12", "blob 7"] },
  ]);
  // Every command ends with the deadline.
  expect(run.mock.calls.every(([{ signal }]) => signal === never)).toBe(true);
});

const manyFiles = (count: number) => {
  const names = Array.from({ length: count }, (_, index) => `.factory/${index + 10}`);
  return Object.fromEntries(names.map((name) => [name, "x"]));
};
test("with more files than a Declaration may have, no content comes, and each one has its name", async (t) => {
  const most = await transferFor(t, { files: manyFiles(64) });
  assert(most.read.kind === "read");
  expect(new Set(most.read.files.map(({ content }) => content?.length))).toEqual(new Set([1]));

  const link = { link: "x" };
  const { read, fetches } = await transferFor(t, {
    files: { ...manyFiles(64), ".factory/link": link },
  });
  assert(read.kind === "too-many");
  expect(read.files).toHaveLength(65);
  expect(read.files[0]).toEqual({ path: "10", content: new Uint8Array(), executable: false });
  expect(read.files.at(-1)).toEqual({ path: "link", content: null, executable: false });
  expect(fetches).toBe(1);
});

test.for<[string, Parameters<typeof transferFor>[1], unknown]>([
  ["a branch without the folder", { branch: "a/b" }, missing],
  [
    "a folder that is a submodule",
    { files: { ".factory": { submodule: "1".repeat(40) } } },
    { kind: "read", files: [{ path: ".factory", content: null, executable: false }] },
  ],
])("nothing more comes for %s", async ([, what, answer], t) => {
  const { read, fetches } = await transferFor(t, what);
  expect(read).toEqual(answer);
  expect(fetches).toBe(1);
});

const noSpace: Outcome = {
  kind: "exited",
  code: 128,
  stdout: Buffer.of(),
  stderr: "fatal: No space left on device\nhint: x\n",
};
const full = { kind: "refused", reason: "O `git` respondeu: `fatal: No space left on device`." };
test.for<[string, Record<string, Outcome>, unknown]>([
  ["the disk is full before the transfer", { init: noSpace }, full],
  ["the disk is full in the transfer", { fetch: noSpace }, full],
  ["the disk is full in the transfer of the contents", { "--refetch": noSpace }, full],
  ["it takes too long", { fetch: { kind: "timed-out" } }, silent],
  ["the contents take too long", { "--refetch": { kind: "timed-out" } }, silent],
  ["what came is damaged", { "ls-tree": noSpace }, silent],
  ["the contents that came are damaged", { "cat-file": noSpace }, silent],
  ["the reading does not end", { "ls-tree": { kind: "timed-out" } }, silent],
])("no file is known, and nothing stays: %s", async ([, instead, why], t) => {
  const { read, logged } = await transferFor(t, { instead });
  expect(read).toEqual(why);
  expect(logged[0]).toMatchObject({ code: "git-failed" });
});
