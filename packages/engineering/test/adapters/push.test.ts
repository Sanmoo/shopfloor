// What is proven here is what `git` does to the repository of the team.
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { setImmediate } from "node:timers/promises";
import { runGit } from "@factory/shared/command";
import { assert, expect, test, type TestContext } from "vitest";
import { createCodeHost } from "../../src/adapters/code-host.ts";
import { isOwn } from "../../src/domain/pull-request.ts";
import { addPullRequest, factory } from "../doubles/github.ts";
import { engineeringFor, programOf, w1 } from "../e2e/engineering.ts";
import { branchesOf, commitTo, git, onArrival, refsOf } from "../git.ts";

const branch = "factory/42-9f3a1c2e";
const signal = new AbortController().signal;

/** The Installation has the 777, `acme/shop`, and in it two commits of the agent, `c1` and `c2`, and one of another history, `x1`. */
async function published(t: TestContext) {
  const place = await engineeringFor(t);
  const { publish, folderOf, github, directory, run, logged } = place;
  const { path, a1 } = await publish("acme/shop", 777);
  const local = folderOf(777);
  await mkdir(local);
  await git(local, ["init", "--quiet", "--bare"]);
  await git(local, ["fetch", "--quiet", "--no-tags", path, "main:refs/units/work"]);
  const c1 = await commitTo(local, "refs/units/work", "c1");
  const c2 = await commitTo(local, "refs/units/work", "c2");
  const x1 = await commitTo(local, "refs/units/other", "x1");
  const log = (entry: Record<string, unknown>) => void logged.push(entry);
  const codeHost = createCodeHost({ directory, github, log, runGit: run });

  let asked = 0;
  const confirm = async () => (asked += 1) > 0;
  const sending = { repository: { number: 777, name: "acme/shop" }, branch, confirm, signal };
  return {
    ...place,
    path,
    local,
    a1,
    c1,
    c2,
    x1,
    push: (commit: string, expected: string | null) =>
      codeHost.push({ ...sending, commit, expected }),
    read: () =>
      codeHost.read({
        repository: { number: 777, node: "R_777" },
        branch,
        purpose: "verification",
        signal,
      }),
    open: (body: string) =>
      codeHost.createPullRequest({ ...sending, base: "main", title: "T", body, isDraft: true }),
    /** How many times the last question was asked. */
    asked: () => asked,
    /** What runs in GitHub when something arrives. */
    onArrival: (name: string, script: string) => onArrival(path, name, script),
  };
}

test("a branch is born and goes ahead, and nothing else changes", async (t) => {
  const place = await published(t);
  const { path, local, a1, c1, c2, push, asked, logged, run, credentials } = place;
  const before = await refsOf(path);
  const kept = await refsOf(local);

  expect(await push(c1, null)).toEqual({ kind: "confirmed" });
  expect(await refsOf(path)).toEqual([`refs/heads/${branch} ${c1}`, ...before]);
  // The commit is already there, whoever sent it.
  expect(await push(c1, null)).toEqual({ kind: "confirmed" });
  expect(await push(c2, c1)).toEqual({ kind: "confirmed" });
  expect(branchesOf(path)).toEqual({ main: a1, [branch]: c2 });
  expect(asked()).toBe(3);

  expect(await refsOf(local)).toEqual(kept);
  expect(logged).toEqual([]);
  const { header, token } = await credentials();
  const commands = run.mock.calls.map(([command]) => command);
  expect(JSON.stringify(commands.map(({ args }) => args))).not.toContain(token);
  expect(JSON.stringify(commands.map(({ args }) => args))).not.toContain(header);
  const withToken = commands.filter(({ env }) => JSON.stringify(env).includes(header));
  expect(new Set(withToken.map(programOf))).toEqual(new Set(["push"]));
  expect(await git(local, ["config", "--list", "--local"])).not.toMatch(/extraheader|github/i);
});

test("a branch that a person moved or deleted stays as they left it", async (t) => {
  const { path, c1, c2, x1, local, push, read } = await published(t);
  await git(path, ["fetch", "--quiet", local, `${x1}:refs/heads/${branch}`]);
  const left = await refsOf(path);

  expect(await push(c1, null)).toEqual({ kind: "moved" });
  expect(await push(c2, c1)).toEqual({ kind: "moved" });
  expect(await refsOf(path)).toEqual(left);
  expect(await read()).toMatchObject({ kind: "read", tip: x1, inTheWay: null });

  await git(path, ["update-ref", "-d", `refs/heads/${branch}`]);
  expect(await push(c2, c1)).toEqual({ kind: "moved" });
  expect(await read()).toMatchObject({ kind: "read", tip: null });
});

test("what would write the history again, or delete the branch, is a defect", async (t) => {
  const { path, c1, c2, x1, push, asked, logged } = await published(t);
  await push(c2, null);
  const left = await refsOf(path);

  for (const commit of [x1, c1])
    await expect(push(commit, c2)).rejects.toThrow(`${commit} does not come after ${c2}`);
  for (const commit of ["", "HEAD", `+${c1}`, c1.slice(1)])
    await expect(push(commit, c2)).rejects.toThrow("not a commit");
  expect(logged).toEqual([]);
  // The Installation does not have what is there: nobody knows what would be lost.
  expect(await push(c2, "1".repeat(40))).toEqual({ kind: "not-sent" });
  expect(logged).toMatchObject([{ code: "git-failed", command: "rev-list" }]);

  expect(asked()).toBe(1);
  expect(await refsOf(path)).toEqual(left);
});

test.for([
  ["above", "factory"],
  ["below", `${branch}/x`],
] as const)("a name taken by another branch, %s", async ([, other], t) => {
  const { path, a1, c1, push, read } = await published(t);
  await git(path, ["update-ref", `refs/heads/${other}`, a1]);
  const left = await refsOf(path);
  const reference = `refs/heads/${other}`;

  expect(await read()).toMatchObject({ kind: "read", tip: null, inTheWay: reference });
  expect(await push(c1, null)).toEqual({ kind: "name-taken", reference });
  expect(await refsOf(path)).toEqual(left);
});

test("a branch with a name that only begins like the other is not in the way", async (t) => {
  const { path, a1, c1, push, read } = await published(t);
  for (const other of ["factory-2", `${branch}0`])
    await git(path, ["update-ref", `refs/heads/${other}`, a1]);
  expect(await read()).toMatchObject({ kind: "read", inTheWay: null });
  expect(await push(c1, null)).toEqual({ kind: "confirmed" });
});

test("a rule of the repository refuses, in its own words", async (t) => {
  const { path, c1, push, onArrival } = await published(t);
  const left = await refsOf(path);
  await onArrival(
    "pre-receive",
    'printf "error: GH006: Protected branch.\\n\\n  Ask Ana.  \\n" >&2; exit 1',
  );

  const message = "pre-receive hook declined\nerror: GH006: Protected branch.\n  Ask Ana.";
  expect(await push(c1, null)).toEqual({ kind: "refused", message });
  expect(await refsOf(path)).toEqual(left);
});

test("a person moves or deletes the branch while it is being sent", async (t) => {
  const { path, a1, c1, c2, push, onArrival } = await published(t);
  const meanwhile = (change: string) =>
    // `git` lets a hook write only outside of the arrival.
    onArrival("pre-receive", `unset GIT_QUARANTINE_PATH; git update-ref ${change}`);
  const move = `refs/heads/${branch} ${a1}`;
  await meanwhile(move);
  expect(await push(c1, null)).toEqual({ kind: "moved" });
  expect(branchesOf(path)[branch]).toBe(a1);

  for (const [change, left] of [
    [move, a1],
    [`-d refs/heads/${branch}`, undefined],
  ] as const) {
    await onArrival("pre-receive", "exit 0");
    expect(await push(c1, a1)).toEqual({ kind: "confirmed" });
    await meanwhile(change);
    expect(await push(c2, c1)).toEqual({ kind: "moved" });
    expect(branchesOf(path)[branch]).toBe(left);
  }
});

test("the first question of `git` is refused, or GitHub is out of service: nothing is sent", async (t) => {
  const { path, c1, push, run, logged } = await published(t);
  const left = await refsOf(path);
  const denied = "Permission to acme/shop.git denied to factory[bot].";
  let status = 403;
  let words = "You have exceeded a secondary rate limit. Please wait a few minutes.";
  const server = createServer((_, response) =>
    response.writeHead(status, { "content-type": "text/plain" }).end(`${words}\n`),
  );
  t.onTestFinished(() => void server.close());
  await once(server.listen(0, "127.0.0.1"), "listening");
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/acme/shop.git`;
  const toServer: typeof runGit = ({ args, ...command }) =>
    runGit({ ...command, args: args.map((arg) => (arg.startsWith("https:") ? address : arg)) });

  run.mockImplementationOnce(toServer);
  expect(await push(c1, null)).toEqual({ kind: "limited" });
  words = denied;
  run.mockImplementationOnce(toServer);
  expect(await push(c1, null)).toEqual({ kind: "refused", message: denied });
  expect(logged).toEqual([]);
  status = 503;
  words = "Try again later.";
  run.mockImplementationOnce(toServer);
  expect(await push(c1, null)).toEqual({ kind: "not-sent" });
  expect(logged).toMatchObject([{ code: "push-not-sent", reason: words }]);
  expect(await refsOf(path)).toEqual(left);
});

test("the connection drops: before the sending, nothing left; later, only a reading says whether the branch is there", async (t) => {
  const { provider, c1, push, read, onArrival, logged } = await published(t);
  provider.trouble({ kind: "dropped" }, { bucket: "git", times: 1 });
  expect(await push(c1, null)).toEqual({ kind: "not-sent" });
  expect(await read()).toMatchObject({ kind: "read", tip: null });

  await onArrival("reference-transaction", '[ "$1" != committed ] || kill -9 "$PPID"');
  expect(await push(c1, null)).toEqual({ kind: "uncertain" });
  expect(await read()).toMatchObject({ kind: "read", tip: c1 });
  const { reason: _, ...entry } = logged[1]!;
  expect(entry).toEqual({ code: "push-uncertain", repository: "acme/shop", branch });
  expect(logged.map(({ code }) => code)).toEqual(["push-not-sent", "push-uncertain"]);
});

test("another repository takes the name before the sending, and receives nothing", async (t) => {
  const { state, publish, path, c1, push, read, asked } = await published(t);
  state.repositories[0]!.name = "acme/store";
  const other = await publish("acme/SHOP", 888);
  const left = [await refsOf(path), await refsOf(other.path)];

  expect(await push(c1, null)).toEqual({ kind: "other-repository" });
  expect([await refsOf(path), await refsOf(other.path)]).toEqual(left);
  expect(asked()).toBe(0);
  expect(await read()).toMatchObject({ kind: "read", name: "acme/store" });
});

const marker = `<!-- factory:pull-request:k3v9x2m7q1ab ${w1} -->`;

test("one pull request, although the first answer is lost", async (t) => {
  const { provider, clock, state, a1, c1, push, read, open, logged } = await published(t);
  const { pullRequests } = state.repositories[0]!;
  expect(await read()).toEqual({
    kind: "read",
    name: "acme/shop",
    tip: null,
    inTheWay: null,
    pullRequests: [],
  });
  const missing = { kind: "refused", message: "Validation Failed\nPullRequest head invalid" };
  expect(await open(marker)).toEqual(missing);
  await push(c1, null);

  provider.trouble({ kind: "late", ms: 16_000 }, { bucket: "core", times: 1 });
  const lost = open(`${marker}\n\nText`);
  while (pullRequests.length === 0) await setImmediate();
  await clock.advance(15_000);
  expect(await lost).toEqual({ kind: "uncertain" });
  expect(await open(marker)).toEqual({ kind: "already-exists" });
  expect(pullRequests).toHaveLength(1);
  expect(pullRequests[0]).toMatchObject({ head: branch, base: "main", title: "T", isDraft: true });

  const found = await read();
  assert(found.kind === "read");
  expect([found.tip, a1 === c1]).toEqual([c1, false]);
  expect(found.pullRequests).toMatchObject([
    { number: 1, url: "https://github.com/acme/shop/pull/1", state: "open", base: "main" },
  ]);
  expect(isOwn(found.pullRequests[0]!, w1)).toBe(true);
  expect(logged).toMatchObject([{ code: "pull-request-uncertain", reason: "timeout" }]);
});

test("of 103 pull requests with the name of the branch, one is of the Factory", async (t) => {
  const { state, read } = await published(t);
  const [shop] = state.repositories;
  addPullRequest(shop!, { head: "another", author: factory, body: marker });
  for (let n = 0; n < 100; n += 1) addPullRequest(shop!, { head: branch, isFromFork: true });
  addPullRequest(shop!, { head: branch, author: factory, body: marker, isFromFork: true });
  addPullRequest(shop!, { head: branch, body: marker });
  addPullRequest(shop!, { head: branch, author: factory, body: marker, state: "closed" });

  const found = await read();
  assert(found.kind === "read");
  expect(found.pullRequests).toHaveLength(103);
  const own = found.pullRequests.filter((one) => isOwn(one, w1));
  expect(own).toMatchObject([{ number: 104, state: "closed" }]);
});
