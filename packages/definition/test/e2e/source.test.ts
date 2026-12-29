import { generateKeyPairSync } from "node:crypto";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runGit } from "@factory/shared/command";
import { controlledClock } from "@factory/shared/controlled-clock";
import { createGitHub, type GitHub } from "@factory/shared/github";
import { gitHubFake } from "@factory/shared/github-fake";
import { openRateLimiter } from "@factory/shared/rate-limiter";
import { assert, expect, test, vi } from "vitest";
import { createSource } from "../../src/adapters/source.ts";
import type { ListedCommit } from "../../src/application/ports.ts";
import { checkFiles } from "../../src/domain/files.ts";
import { example, withFile, without } from "../domain/example.ts";
import { temporaryFolder } from "../folder.ts";
import { commitFiles, git } from "./repository.ts";

const minute = 60_000;

/** The list, and the text of each file. */
async function readAll({ files, read }: ListedCommit) {
  const contents = await read();
  assert(contents.kind === "read");
  const texts = [...contents.files].map(([path, bytes]) => [path, Buffer.from(bytes).toString()]);
  return { files, texts: Object.fromEntries(texts) as Record<string, string> };
}

const textsOf = (files: typeof example) =>
  Object.fromEntries(Object.entries(files).map(([path, { content }]) => [path, content]));

test("a local repository is read at its branch and at any commit, and only a commit is accepted", async (t) => {
  const folder = await temporaryFolder(t);
  const source = join(folder, "source");
  await mkdir(source);
  await git(source, ["init", "--quiet", "--bare"]);
  const c2 = await commitFiles(source, withFile("README.md", { content: "ignored\n" }));
  await git(source, ["update-ref", "refs/heads/main", c2]);
  const c9 = await commitFiles(source, without("skills/tdd/scripts/run.sh"));
  await git(source, ["update-ref", "refs/heads/a/refs/heads/main", c9]);
  const linked = withFile("agents/linked.yaml", { content: "builder.yaml", kind: "link" });
  const c5 = await commitFiles(
    source,
    withFile("skills/shared", { content: c9, kind: "submodule" }, linked),
  );
  await git(source, ["tag", "-a", "-m", "subject", "v1", c2]);
  const tag = await git(source, ["rev-parse", "refs/tags/v1"]);

  // The Factory may be installed inside a repository of the user.
  await git(folder, ["init", "--quiet"]);
  await git(folder, ["config", "url./nowhere/.insteadOf", source]);
  const incoming = join(folder, "definition", "incoming");
  await mkdir(join(folder, "definition"));
  // Nothing of GitHub is asked for a local repository.
  const reader = createSource({
    github: {} as GitHub,
    clock: controlledClock("2026-12-26T10:00:00Z"),
    incoming,
    runGit,
  });
  const search = { source, startedAt: 0 };

  expect(await reader.tip({ ...search, branch: "main" })).toEqual({ kind: "read", commit: c2 });
  const read = await reader.withCommit({ ...search, commit: c2 }, readAll);
  assert("texts" in read);
  expect(read.texts).toEqual(textsOf(example));
  expect(read.files).toContainEqual({
    path: "skills/tdd/scripts/run.sh",
    kind: "executable",
    size: 9,
  });

  const listed = await reader.withCommit({ ...search, commit: c5 }, async ({ files }) => files);
  assert(!("kind" in listed));
  expect(listed).toContainEqual({ path: "skills/shared", kind: "submodule", size: 0 });
  expect(checkFiles(listed)).toMatchObject([
    { code: "unexpected-file", file: "agents/linked.yaml" },
    { code: "unexpected-file", file: "skills/shared" },
  ]);
  expect(await reader.withCommit({ ...search, commit: tag }, readAll)).toMatchObject({
    kind: "not-read",
    problem: { code: "not-read", message: `\`${tag}\` não é um commit.` },
  });
  expect(await readdir(incoming)).toEqual([]);
});

test("a repository of GitHub is read with a token that only the commands of the network see", async (t) => {
  const folder = await temporaryFolder(t);
  const clock = controlledClock("2026-12-26T10:00:00Z");
  const privateKeyPath = join(folder, "app.pem");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  await writeFile(privateKeyPath, privateKey.export({ type: "pkcs8", format: "pem" }), {
    mode: 0o600,
  });
  const logged: unknown[] = [];
  const limiter = await openRateLimiter({
    file: join(folder, "provider-limits.json"),
    clock,
    log: (entry) => void logged.push(entry),
  });
  const provider = gitHubFake({ clock, worlds: {} });
  const github = provider.withGit(
    createGitHub({
      limiter,
      clock,
      account: async () => ({ kind: "known", appId: 1, privateKeyPath }),
      send: provider.send,
    }).of("definition"),
  );
  const repository = await provider.repository("acme/factory-definition");
  t.onTestFinished(() => rm(repository, { recursive: true }));
  const commit = await commitFiles(repository, example);
  await git(repository, ["update-ref", "refs/heads/main", commit]);

  const run = vi.fn<typeof runGit>(runGit);
  const reader = createSource({ github, clock, incoming: join(folder, "incoming"), runGit: run });
  const search = () => ({ source: "acme/factory-definition", startedAt: clock.elapsed() });
  const tokensAsked = () =>
    provider.calls.filter(({ request }) => request.startsWith("POST ")).length;

  const tip = await reader.tip({ ...search(), branch: "main" });
  expect(tip).toEqual({ kind: "read", commit });
  const missing = await reader.withCommit({ ...search(), commit: "0".repeat(39) + "1" }, readAll);
  expect(missing).toMatchObject({
    kind: "not-read",
    problem: { severity: "inconclusive", message: expect.stringContaining("not our ref") },
  });
  expect(tokensAsked()).toBe(1);

  await clock.advance(2 * minute);
  const read = await reader.withCommit({ ...search(), commit }, readAll);
  expect(read).toMatchObject({ texts: textsOf(example) });
  expect(tokensAsked()).toBe(2);

  const access = await github.git();
  assert(access.kind === "ready");
  const basic = access.env["GIT_CONFIG_VALUE_0"]!.replace("Authorization: Basic ", "");
  const token = Buffer.from(basic, "base64").toString().replace("x-access-token:", "");
  const commands = run.mock.calls.map(([command]) => command);
  expect(commands[0]!.cwd).toBe("/");
  const seen = JSON.stringify([tip, missing, read, logged, commands.map(({ args }) => args)]);
  expect(seen).not.toContain(token);
  expect(seen).not.toContain(basic);
  const withToken = commands.filter(({ env }) => JSON.stringify(env).includes(basic));
  expect(withToken.map(({ args }) => args[0])).toEqual(["ls-remote", "fetch", "fetch"]);
});
