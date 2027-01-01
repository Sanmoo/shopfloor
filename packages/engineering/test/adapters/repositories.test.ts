import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { chmod, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { systemClock } from "@factory/shared/clock";
import { type Outcome, runGit } from "@factory/shared/command";
import type { GitHub, NotDone } from "@factory/shared/github";
import { assert, describe, expect, test, type TestContext, vi } from "vitest";
import { createLocalRepositories } from "../../src/adapters/repositories.ts";
import type { LocalRepositories } from "../../src/application/ports.ts";
import { programOf } from "../e2e/engineering.ts";
import { temporaryFolder } from "../folder.ts";
import { commitTo, git, refsOf } from "../git.ts";

const unit = "9f3a1c2e-1";
const c1 = "1".repeat(40);
const c2 = "2".repeat(40);
const from = {
  number: 777,
  name: "acme/shop",
  branch: "main",
  signal: new AbortController().signal,
};

/** The adapter over a folder with an empty repository, the 777. */
async function adapterFor(t: TestContext, run: typeof runGit) {
  const directory = await temporaryFolder(t);
  const logged: Record<string, unknown>[] = [];
  const access = {
    git: vi.fn<GitHub["git"]>(async () => ({ kind: "ready", env: {} })),
  };
  const repositories = createLocalRepositories({
    directory,
    github: access,
    log: (entry) => void logged.push(entry),
    runGit: run,
  });
  await repositories.recover();
  const folder = join(directory, "repositories", "777.git");
  await mkdir(folder);
  return { directory, folder, logged, access, repositories };
}

const ends: { end: string; outcome: Outcome; reason: string }[] = [
  {
    end: "an error",
    outcome: {
      kind: "exited",
      code: 128,
      stdout: Buffer.alloc(0),
      stderr: "warning: x\nfatal: broken\nfatal: Could not read.\n",
    },
    reason: "fatal: broken",
  },
  {
    end: "an error without a text",
    outcome: { kind: "exited", code: 1, stdout: Buffer.alloc(0), stderr: "" },
    reason: "code 1",
  },
  { end: "the deadline", outcome: { kind: "timed-out" }, reason: "timed-out" },
  {
    end: "an output too large",
    outcome: { kind: "output-too-large" },
    reason: "output-too-large",
  },
  { end: "a signal", outcome: { kind: "killed", signal: "SIGKILL" }, reason: "SIGKILL" },
  {
    end: "no start",
    outcome: { kind: "not-started", reason: "git: ENOENT" },
    reason: "git: ENOENT",
  },
];
const failed = { kind: "failed" };
const acts: {
  act: string;
  programs: readonly string[];
  run: (repositories: LocalRepositories) => Promise<unknown>;
  /** What it answers when `git` said no, and when it did not say anything. */
  answers: readonly [unknown, unknown];
}[] = [
  {
    act: "a copy",
    programs: ["init", "fetch"],
    run: (repositories) => repositories.copy({ ...from, number: 888 }),
    answers: [failed, failed],
  },
  {
    act: "a tip",
    programs: ["fetch", "rev-parse", "update-ref"],
    run: (repositories) => repositories.fetch({ ...from, unit }),
    answers: [failed, failed],
  },
  {
    act: "a reference",
    programs: ["update-ref"],
    run: (repositories) => repositories.keep({ number: 777, unit, commit: c1 }),
    answers: [failed, failed],
  },
  {
    act: "a check",
    programs: ["rev-parse", "rev-list"],
    run: (repositories) => repositories.check({ number: 777, unit, commit: c1, startCommit: c2 }),
    answers: [{ kind: "damaged" }, failed],
  },
  {
    act: "a bundle",
    programs: ["read-tree", "bundle"],
    run: (repositories) =>
      repositories.bundle({ ...from, unit, commit: c1, others: [c2] }, async () => null),
    answers: [{ kind: "damaged" }, failed],
  },
  {
    act: "a start",
    programs: ["for-each-ref", "update-ref"],
    run: (repositories) => repositories.recover(),
    answers: [undefined, undefined],
  },
];
describe.for(acts)("$act", ({ programs, run: act, answers }) => {
  const cases = programs.flatMap((program) => ends.map((each) => ({ program, ...each })));
  test.for(cases)(
    "whose `git $program` ends with $end",
    async ({ program, outcome, reason }, t) => {
      let broken = "";
      const { directory, logged, repositories } = await adapterFor(t, async (command) => {
        if (programOf(command) === broken) return outcome;
        return { kind: "exited", code: 0, stdout: Buffer.from(`${c1}\n`), stderr: "" };
      });
      broken = program;

      expect(await act(repositories)).toEqual(answers[outcome.kind === "exited" ? 0 : 1]);

      expect(logged).toEqual([
        {
          code: "git-failed",
          command: program,
          folder: expect.stringContaining(directory),
          reason,
        },
      ]);
      expect(await readdir(join(directory, "incoming"))).toEqual([]);
      expect(repositories.has(888)).toBe(false);
    },
  );
});

test.for<{ why: string; answer: NotDone; expected: object; logged: unknown[] }>([
  {
    why: "a limit",
    answer: { kind: "not-done", reason: "limited", retryAt: "2026-12-26T10:05:00.000Z" },
    expected: { kind: "limited", retryAt: "2026-12-26T10:05:00.000Z" },
    logged: [],
  },
  {
    why: "no account",
    answer: { kind: "not-done", reason: "no-account", detail: "sem conta" },
    expected: failed,
    logged: [{ code: "github-access-failed", reason: "sem conta" }],
  },
])("nothing comes without the access to GitHub: $why", async ({ answer, expected, logged }, t) => {
  const place = await adapterFor(t, runGit);
  place.access.git.mockResolvedValue(answer);

  expect(await place.repositories.copy({ ...from, number: 888 })).toEqual(expected);
  expect(place.repositories.has(888)).toBe(false);
  expect(place.logged).toEqual(logged);
});

test("the last transfer to end deletes the halves that they left, and one that starts then keeps its own", async (t) => {
  const ends: ((outcome: Outcome) => void)[] = [];
  const { folder, repositories } = await adapterFor(t, async (command) => {
    if (programOf(command) !== "fetch")
      return { kind: "exited", code: 0, stdout: Buffer.from(c1), stderr: "" };
    const { promise, resolve } = Promise.withResolvers<Outcome>();
    writeFileSync(join(packs, `tmp_pack_${ends.push(resolve)}`), "half");
    return await promise;
  });
  const packs = join(folder, "objects", "pack");
  await mkdir(packs, { recursive: true });
  await writeFile(join(packs, "pack-1.pack"), "whole");
  const start = async () => {
    const answer = repositories.fetch({ ...from, unit });
    await setImmediate();
    return { answer };
  };

  const [first, second] = [await start(), await start()];
  ends[0]!({ kind: "timed-out" });
  expect(await first.answer).toEqual(failed);
  expect(await readdir(packs)).toHaveLength(3);

  ends[1]!({ kind: "exited", code: 0, stdout: Buffer.alloc(0), stderr: "" });
  await setImmediate();
  const third = await start();
  expect(await second.answer).toEqual({ kind: "kept", commit: c1 });
  expect((await readdir(packs)).toSorted()).toEqual(["pack-1.pack", "tmp_pack_3"]);

  ends[2]!({ kind: "killed", signal: "SIGKILL" });
  expect(await third.answer).toEqual(failed);
  expect(await readdir(packs)).toEqual(["pack-1.pack"]);
});

test("a transfer that ends deletes nothing while a bundle is being made", async (t) => {
  const { promise, resolve } = Promise.withResolvers<Outcome>();
  const done = { kind: "exited", code: 0, stdout: Buffer.from(c1), stderr: "" } as const;
  const begun = Promise.withResolvers<void>();
  const { folder, repositories } = await adapterFor(t, async (command) => {
    if (programOf(command) !== "bundle") return done;
    begun.resolve();
    return await promise;
  });
  const packs = join(folder, "objects", "pack");
  await mkdir(packs, { recursive: true });
  await writeFile(join(packs, "tmp_pack_1"), "half");

  const kept = { ...from, unit, commit: c1, others: [] };
  const bundled = repositories.bundle(kept, async (path) => basename(path));
  await begun.promise;
  expect(await repositories.fetch({ ...from, unit })).toMatchObject({ kind: "kept" });
  expect(await readdir(packs)).toEqual(["tmp_pack_1"]);
  resolve(done);
  expect(await bundled).toEqual({ kind: "used", answer: "code.bundle" });
  expect(await readdir(packs)).toEqual([]);
});

// From here on, what is proved is what `git` itself does.

/** The repository 777 has `c1`, that the unit started from, and `c2`, which nothing holds yet. */
async function repositoryFor(t: TestContext, run = runGit) {
  const place = await adapterFor(t, run);
  const { folder } = place;
  await git(folder, ["init", "--quiet", "--bare"]);
  const [start, tip] = [
    await commitTo(folder, "refs/targets/main", "c1"),
    await commitTo(folder, "refs/targets/main", "c2"),
  ];
  await git(folder, ["update-ref", "refs/targets/main", start]);
  const kept = { number: 777, unit, commit: tip };
  return { ...place, kept, check: () => place.repositories.check({ ...kept, startCommit: start }) };
}

test("a commit is whole while the unit keeps it and nothing of it is missing", async (t) => {
  const { folder, repositories, kept, check } = await repositoryFor(t);
  const { commit } = kept;
  const ref = `refs/units/${unit}/${commit}`;
  expect(await check()).toEqual({ kind: "damaged" });
  expect(await repositories.keep(kept)).toEqual({ kind: "kept" });
  expect(await check()).toEqual({ kind: "whole" });

  await git(folder, ["update-ref", ref, "refs/targets/main"]);
  expect(await check()).toEqual({ kind: "damaged" });
  await git(folder, ["update-ref", ref, commit]);

  const lose = async (file: string) => {
    const object = await git(folder, ["rev-parse", file]);
    await rm(join(folder, "objects", object.slice(0, 2), object.slice(2)));
  };
  // What came before the start of the unit is not of its commits.
  await lose("refs/targets/main:code.txt");
  expect(await check()).toEqual({ kind: "whole" });
  await lose(`${commit}:code.txt`);
  expect(await check()).toEqual({ kind: "damaged" });

  expect(await repositories.keep({ ...kept, commit: c1 })).toEqual(failed);
});

const lend = async (path: string) => {
  const { mode } = await stat(dirname(path));
  return { mode: mode & 0o777, bytes: await readFile(path) };
};
test("whether the tip has a commit: one that is not here is denied only by a history that is whole", async (t) => {
  const { folder, logged, repositories } = await adapterFor(t, runGit);
  await git(folder, ["init", "--quiet", "--bare"]);
  const main = "refs/heads/main";
  const commits = [];
  for (const text of ["1", "2", "3"]) commits.push(await commitTo(folder, main, text));
  const [first, second, tip] = commits as [string, string, string];
  // Another history, and a commit beside this one.
  const apart = await commitTo(folder, "refs/heads/release", "x");
  await git(folder, ["update-ref", "refs/heads/later", first]);
  const beside = await commitTo(folder, "refs/heads/later", "y");
  // One file for each object.
  const [pack] = await readdir(join(folder, "objects/pack")).catch(() => []);
  expect(pack).toBeUndefined();
  const { signal } = from;
  const answerTo = async (commit: string) =>
    (await repositories.includes({ number: 777, tip, commit, canDeny: true, signal })).kind;

  for (const commit of [first, second, tip]) expect(await answerTo(commit)).toBe("yes");
  for (const commit of [apart, beside, c1]) expect(await answerTo(commit)).toBe("no");
  const unheard = { number: 777, tip, commit: c1, canDeny: false, signal };
  expect(await repositories.includes(unheard)).toEqual({ kind: "failed" });
  expect(logged).toEqual([]);

  const fileOf = (commit: string) => join(folder, "objects", commit.slice(0, 2), commit.slice(2));
  await rm(fileOf(second));
  for (const commit of [second, apart, c1]) expect(await answerTo(commit)).toBe("failed");
  const aborted = { number: 777, tip, commit: first, canDeny: true, signal: AbortSignal.abort() };
  expect(await repositories.includes(aborted)).toEqual({ kind: "failed" });
});

test.for([
  // As when the system refuses to open a file for a moment.
  { name: "has it: nobody knows", history: `${c2}\n${c1}\n`, kind: "failed" },
  { name: "is long and does not: no", history: `${c2}\n`.repeat(30_000), kind: "no" },
])("the first look does not find the commit, and the history $name", async (given, t) => {
  const answers: Readonly<Record<string, string>> = {
    "cat-file": `${c1} missing\n`,
    "rev-list": given.history,
  };
  const run = async (command: Parameters<typeof runGit>[0]): Promise<Outcome> => {
    const stdout = Buffer.from(answers[programOf(command)!]!);
    if (stdout.length > command.maxOutputBytes) return { kind: "output-too-large" };
    return { kind: "exited", code: 0, stdout, stderr: "" };
  };
  const { repositories } = await adapterFor(t, run);
  const { signal } = from;
  const asked = { number: 777, tip: c2, commit: c1, canDeny: true, signal };
  expect(await repositories.includes(asked)).toEqual({ kind: given.kind });
});

test("a bundle has the commits of the unit and all that comes before them, and is gone after its use", async (t) => {
  const { directory, folder, repositories, kept } = await repositoryFor(t);
  const { commit } = kept;
  const loose = await commitTo(folder, "refs/made", "loose");
  const start = await git(folder, ["rev-parse", "refs/targets/main"]);
  for (const each of [commit, loose, start]) await repositories.keep({ ...kept, commit: each });

  const others = [start, loose, start];
  const lent = await repositories.bundle({ ...from, ...kept, others }, lend);
  assert(lent.kind === "used");
  expect(lent.answer.mode).toBe(0o700);
  expect(await readdir(join(directory, "incoming"))).toEqual([]);

  const bundle = join(directory, "code.bundle");
  await writeFile(bundle, lent.answer.bytes);
  const other = join(directory, "other");
  await mkdir(other);
  await git(other, ["init", "--quiet", "--bare"]);
  await git(other, ["fetch", "--quiet", bundle, "+refs/*:refs/*"]);
  expect((await refsOf(other)).toSorted()).toEqual(
    [commit, loose, start].map((each) => `refs/units/${unit}/${each} ${each}`).toSorted(),
  );
  await git(other, ["fsck", "--strict"]);

  // Nobody works in it: it has no files, and no list of them.
  expect(await readdir(folder)).not.toContain("index");

  const failing = repositories.bundle({ ...from, ...kept, others }, async () => {
    throw new Error("broken");
  });
  await expect(failing).rejects.toThrow("broken");
  expect(await readdir(join(directory, "incoming"))).toEqual([]);
});

test("a bundle that is not made says why", async (t) => {
  let trouble: Outcome | null = null;
  const place = await repositoryFor(t, async (command) =>
    trouble && programOf(command) === "bundle" ? trouble : await runGit(command),
  );
  const { folder, repositories, kept } = place;
  const bundle = async (commit = kept.commit) => {
    await repositories.keep({ ...kept, commit });
    return await repositories.bundle({ ...from, ...kept, commit, others: [] }, async () => null);
  };
  expect(await bundle()).toEqual({ kind: "used", answer: null });
  for (const stderr of [
    "fatal: sha1 file '<stdout>' write error. Out of diskspace\nerror: pack-objects died\n",
    "fatal: unable to create 'x': No space left on device\n",
    "fatal: write error: Disk quota exceeded\n",
  ]) {
    trouble = { kind: "exited", code: 128, stdout: Buffer.alloc(0), stderr };
    expect(await bundle()).toEqual({ kind: "full" });
  }
  trouble = null;

  // `git` lets nobody write these names, and still keeps a commit that has them.
  const blob = await git(folder, ["hash-object", "-w", "--stdin"], "x");
  for (const name of [".git", "..", ".GIT"]) {
    const entry = Buffer.concat([Buffer.from(`100644 ${name}\0`), Buffer.from(blob, "hex")]);
    const write = ["hash-object", "-w", "-t", "tree", "--literally", "--stdin"];
    const tree = await git(folder, write, entry);
    const identity = ["-c", "user.name=x", "-c", "user.email=x@example.invalid"];
    const commit = await git(folder, [...identity, "commit-tree", "-m", "x", tree]);
    expect(await bundle(commit)).toEqual({ kind: "path-refused" });
  }

  // Missing in the history, where the check of a commit does not look.
  const old = await git(folder, ["rev-parse", "refs/targets/main:code.txt"]);
  await rm(join(folder, "objects", old.slice(0, 2), old.slice(2)));
  expect(await bundle()).toEqual({ kind: "damaged" });
});

test("no hook of the repository runs, and a reference that is locked for a moment is waited for", async (t) => {
  const { directory, folder, logged, repositories, kept } = await repositoryFor(t);
  const hook = join(folder, "hooks", "reference-transaction");
  const mark = join(directory, "ran");
  await mkdir(join(folder, "hooks"));
  await writeFile(hook, `#!/bin/sh\ntouch '${mark}'\n`);
  await chmod(hook, 0o755);
  const lock = join(folder, `refs/units/${unit}/${kept.commit}.lock`);
  await mkdir(join(folder, "refs/units", unit), { recursive: true });
  await writeFile(lock, "");

  // Without a setting, `git` gives up after 0.1 s.
  const keeping = repositories.keep(kept);
  await systemClock.sleep(500);
  await rm(lock);

  expect(await keeping).toEqual({ kind: "kept" });
  // A start that finds nothing left has nothing to say.
  await repositories.recover();
  expect(logged).toEqual([]);
  expect(await readdir(directory)).toEqual(["incoming", "repositories"]);
});

test("a damaged repository does not lead to the one of the user around it", async (t) => {
  const { directory, folder, logged, repositories } = await adapterFor(t, runGit);
  await git(directory, ["init", "--quiet", "--bare"]);
  const commit = await commitTo(directory, "refs/incoming/of-the-user", "c1");

  await repositories.recover();
  expect(await repositories.keep({ number: 777, unit, commit })).toEqual(failed);

  expect(await refsOf(directory)).toEqual([`refs/incoming/of-the-user ${commit}`]);
  expect(await readdir(folder)).toEqual([]);
  expect(logged.map(({ reason }) => reason)).toEqual(
    Array(2).fill("fatal: not a git repository: '.'"),
  );
});

test("a copy never takes the place of a repository that is there", async (t) => {
  const nothing: Outcome = { kind: "exited", code: 0, stdout: Buffer.alloc(0), stderr: "" };
  const { directory, folder, repositories, kept } = await repositoryFor(t, async (command) =>
    programOf(command) === "fetch" ? nothing : await runGit(command),
  );
  await repositories.keep(kept);
  const before = await refsOf(folder);

  await expect(repositories.copy(from)).rejects.toThrow("ENOTEMPTY");
  expect(await refsOf(folder)).toEqual(before);
  expect(await readdir(join(directory, "incoming"))).toEqual([]);
});

test("a `git` that does not obey the signal holds the start, which says so", async (t) => {
  const { folder: cwd, repositories } = await repositoryFor(t);
  const child = spawn("git", ["--git-dir=.", "cat-file", "--batch"], { cwd });
  t.onTestFinished(() => void child.kill("SIGKILL"));
  // Until it answers, the process may not have the name of `git` yet.
  child.stdin.write("nothing\n");
  await once(child.stdout, "data");
  vi.spyOn(systemClock, "sleep").mockResolvedValue();
  const kill = vi.spyOn(process, "kill").mockReturnValue(true);
  t.onTestFinished(() => void vi.restoreAllMocks());

  await expect(repositories.recover()).rejects.toThrow("does not end");
  expect(new Set(kill.mock.calls.map(([pid]) => pid))).toEqual(new Set([child.pid]));
});
