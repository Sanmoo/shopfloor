import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { chmod, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { systemClock } from "@factory/shared/clock";
import { type Outcome, runGit } from "@factory/shared/command";
import type { GitHub, NotDone } from "@factory/shared/github";
import { describe, expect, test, type TestContext, vi } from "vitest";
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
  vi.spyOn(systemClock, "sleep").mockResolvedValue();
  const kill = vi.spyOn(process, "kill").mockReturnValue(true);
  t.onTestFinished(() => void vi.restoreAllMocks());

  await expect(repositories.recover()).rejects.toThrow("does not end");
  expect(new Set(kill.mock.calls.map(([pid]) => pid))).toEqual(new Set([child.pid]));
});
