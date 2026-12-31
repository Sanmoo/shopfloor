import { randomUUID } from "node:crypto";
import type { SandboxOperation } from "@factory/resources/api/sandbox-operation";
import { systemClock } from "@factory/shared/clock";
import { assert, expect, test, type TestContext, vi } from "vitest";
import type { Change } from "../../src/domain/change.ts";
import { commitOnly, commitTo, git } from "../git.ts";
import { engineeringFor, w1 } from "./engineering.ts";

const activity = { unit: w1, run: "r1", position: "0", attempt: 1 };
const request = { ...activity, sandbox: "S1", mayModify: true };
const branch = "factory/42-9f3a1c2e";

/** W1 has its Declaration, and there are two sandboxes, without code. */
async function begin(t: TestContext, image?: Record<string, string>) {
  const place = await engineeringFor(t, image);
  const { sandboxOperation, sandboxSituation, clock, database, folderOf } = place;
  const { path } = await place.publish("acme/shop", 777);
  const commit = await commitOnly(path, "refs/heads/main", {
    "code.txt": "a2",
    "run.sh": { executable: "ls\n" },
    "AGENTS.md": { link: "docs/missing.md" },
    "lib/vendor": { submodule: "1".repeat(40) },
    ".gitattributes": "*.txt filter=mark diff=mark\n",
    ".factory/Dockerfile": "FROM debian:13\n",
  });
  await place.register(w1);
  place.module().start();
  for (const sandbox of ["S1", "S2"]) {
    sandboxOperation.open(sandbox);
    sandboxSituation.situations.set(sandbox, { kind: "alive" });
  }
  assert("commit" in (await place.bring(w1)));

  /** The output of a script that runs there, as the agent would. */
  async function inside(script: string, resource = "S1", cwd = "/workspace/checkout") {
    const command = { resource, id: randomUUID(), invocation: null, cwd, seconds: 60 };
    const argv = ["sh", "-c", script];
    const answer = await sandboxOperation.run({ ...command, argv, maxOutputBytes: 100_000 });
    assert(answer.kind === "finished", answer.kind);
    const [stdout, stderr] = [answer.stdout, answer.stderr].map((each) =>
      Buffer.from(each).toString().trim(),
    );
    expect([answer.exitCode, stderr]).toEqual([0, ""]);
    return stdout!;
  }
  /** The answer, while the clock goes on for who waits between two steps. */
  async function answered<Answer>(asked: Promise<Answer>): Promise<Answer> {
    let isOver = false;
    const over = asked.finally(() => (isOver = true));
    while (!isOver) {
      await clock.advance(10_000);
      await systemClock.sleep(5);
    }
    return await over;
  }
  return {
    ...place,
    path,
    commit,
    inside,
    prepare: (other: Partial<typeof request> = {}) =>
      answered(place.module().changeAroundActivity.prepare({ ...request, ...other })),
    /** A commit that exists only in the Installation, and that the unit keeps. */
    keep: async (content: string, parent: string) => {
      const cwd = folderOf(777);
      await git(cwd, ["update-ref", "refs/made", parent]);
      const made = await commitTo(cwd, "refs/made", content);
      await git(cwd, ["update-ref", `refs/units/${w1}/${made}`, made]);
      await git(cwd, ["update-ref", "-d", "refs/made"]);
      return made;
    },
    changeRecord: (decide: (current: Change) => Change) => {
      const row = database.read.one("SELECT document FROM changes WHERE id = ?", w1)!;
      const next = decide(JSON.parse(String(row["document"])) as Change);
      database.transaction((db) =>
        db.run("UPDATE changes SET document = ? WHERE id = ?", JSON.stringify(next), w1),
      );
    },
  };
}

const ready = (commit: string) => ({
  kind: "ready",
  checkouts: [{ repository: "acme/shop", path: "/workspace/checkout", commit }],
  change: { startCommit: commit, base: "main", currentCommit: null, hasPullRequest: false },
  recovery: [],
});

test("the agent finds the commit in the branch of the Work, whole and clean, with no way out to GitHub", async (t) => {
  const { commit, inside, prepare, path, credentials, expectSound } = await begin(t);
  await commitOnly(path, "refs/heads/main", { "code.txt": "a3" });

  expect(await prepare()).toEqual(ready(commit));

  expect(await inside("git symbolic-ref HEAD; git rev-parse HEAD origin/main")).toBe(
    `refs/heads/${branch}\n${commit}\n${commit}`,
  );
  expect(await inside("git status --porcelain; git remote; git stash list")).toBe("");
  expect(await inside("cat code.txt; readlink AGENTS.md; test -x run.sh; ls -A lib/vendor")).toBe(
    "a2docs/missing.md",
  );
  // What is on the disk, and not what the index says.
  expect(
    await inside("git add --renormalize -A; test $(git write-tree) = $(git rev-parse HEAD^{tree})"),
  ).toBe("");
  expect(
    await inside(
      "git rev-list --count HEAD; git fsck --strict; ls -A .. ../transfer; ls .git | grep -E 'hooks|FETCH_HEAD' || true",
    ),
  ).toBe("2\n..:\ncheckout\ntransfer\n\n../transfer:");

  await inside("echo c1 > code.txt; git commit --quiet --all --message c1");
  expect(
    await inside("git diff --name-only origin/main; git log -1 --format='%an <%ae> %G?'"),
  ).toBe("code.txt\nFactory Builder <factory-builder@users.noreply.invalid> N");
  const { header, token } = await credentials();
  const search = `! grep --recursive --fixed-strings --regexp='${token}' --regexp='${header}' /proc/self/environ ..`;
  expect(await inside(search)).toBe("");
  await expectSound();
});

test("what the agent did stays, whoever asks again, and another sandbox gets what was kept", async (t) => {
  const place = await begin(t);
  const { commit, inside, prepare, restart, keep, changeRecord, expectSound } = place;
  const [first, same] = await Promise.all([prepare(), prepare()]);
  expect(same).toEqual(first);
  await inside("echo c1 > code.txt; git commit --quiet --all --message c1");
  await inside("echo more >> code.txt; echo new > new.txt; rm run.sh; git add new.txt");
  const look =
    "git rev-parse HEAD; git status --porcelain; cat code.txt; ls -l --time-style=full-iso . ..";
  const left = await inside(look);
  // Only the folder of what comes and goes changes.
  const seen = (text: string) => text.replaceAll(/^.* transfer$/gm, "");

  expect(await prepare()).toEqual(first);
  (await restart()).start();
  expect(await prepare()).toEqual(first);
  expect(await inside(look)).toBe(left);
  expect(await prepare({ attempt: 2 })).toEqual(first);
  expect(seen(await inside(look))).toBe(seen(left));

  const point = await keep("c1", commit);
  const loose = await keep("x1", commit);
  changeRecord((current) => ({
    ...current,
    loose: [loose],
    occurrences: [
      {
        ...current.occurrences[0]!,
        points: [{ commit: point, isEmergency: false, refusal: null }],
      },
    ],
  }));
  const second = await prepare({ attempt: 3, sandbox: "S2" });
  expect(second).toMatchObject({ checkouts: [{ commit: point }], change: { startCommit: commit } });
  assert(second.kind === "ready");
  expect(second.recovery.map(({ code }) => code)).toEqual(["restored", "loose-work"]);
  const refs = `git rev-parse HEAD origin/main refs/factory/loose/${loose}; git status --porcelain; cat code.txt`;
  expect(await inside(refs, "S2")).toBe(`${point}\n${commit}\n${loose}\nc1`);
  expect(seen(await inside(look))).toBe(seen(left));
  await expectSound();
});

test("nothing that the image configured for `git` runs or counts, nor what was in the place of the code", async (t) => {
  const { commit, inside, prepare, expectSound } = await begin(t, {
    GIT_DIR: "/nowhere",
    GIT_TEMPLATE_DIR: "/nowhere",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "core.autocrlf",
    GIT_CONFIG_VALUE_0: "true",
  });
  await inside(
    `unset GIT_DIR GIT_TEMPLATE_DIR GIT_CONFIG_COUNT
     mkdir -p home/.config/git hooks checkout/.git transfer
     touch checkout/old.txt checkout/.git/index.lock
     printf '#!/bin/sh\\ntouch "$HOME/ran-hook"\\n' > hooks/post-checkout
     chmod +x hooks/post-checkout
     cp hooks/post-checkout hooks/reference-transaction
     printf '* text eol=crlf\\n' > home/.config/git/attributes
     git config --global core.hooksPath "$PWD/hooks"
     git config --global core.fsmonitor 'touch "$HOME/ran-monitor"; false'
     git config --global filter.mark.smudge 'touch "$HOME/ran-filter"; cat'
     git config --global filter.mark.clean 'touch "$HOME/ran-filter"; cat'
     git config --global filter.mark.required true
     git config --global fetch.fsckObjects true
     git config --global commit.gpgSign true
     git config --global user.name Somebody`,
    "S1",
    "/workspace",
  );

  expect(await prepare()).toEqual(ready(commit));

  expect(await inside("ls -A ../home; ls; cat run.sh | od -c | head -1; cat .git/HEAD")).toBe(
    `.config\n.gitconfig\nAGENTS.md\ncode.txt\nlib\nrun.sh\n0000000   l   s  \\n\nref: refs/heads/${branch}`,
  );
  // Nobody there can sign, whatever the image asks for.
  await inside(
    "unset GIT_DIR GIT_TEMPLATE_DIR; git -c core.hooksPath= commit --quiet --allow-empty --message c1",
  );
  await expectSound();
});

test("a command that the Factory gave up on never touches the code, although it arrives", async (t) => {
  const { commit, inside, prepare, sandboxOperation, expectSound } = await begin(t);
  const run = sandboxOperation.run.bind(sandboxOperation);
  let late: { arrive: () => void; answer: ReturnType<SandboxOperation["run"]> } | undefined;
  vi.spyOn(sandboxOperation, "run").mockImplementationOnce(async (command) => {
    late = { arrive: sandboxOperation.hold("S1", command.id), answer: run(command) };
    return { kind: "unreachable" };
  });

  expect(await prepare()).toEqual(ready(commit));
  await inside("echo c1 > code.txt");
  late!.arrive();
  expect(await late!.answer).toMatchObject({ kind: "interrupted" });
  expect(await inside("cat code.txt")).toBe("c1");
  await expectSound();
});

test("a sandbox that ended is waited for, and one that refuses is changed for another", async (t) => {
  const { commit, prepare, sandboxOperation, sandboxSituation, logged, expectSound } =
    await begin(t);
  sandboxOperation.end("S1");
  const fact = { code: "work-refused", text: "o ambiente recusou os arquivos do código" };
  expect(await prepare()).toEqual({ kind: "sandbox-unusable", fact });
  sandboxSituation.situations.set("S1", { kind: "ceased" });
  expect(await prepare()).toEqual({ kind: "inconclusive" });

  sandboxOperation.disconnect("S2");
  const text = "não foi possível enviar o código ao ambiente";
  const blocked = { kind: "blocked", fact: { code: "transfer-failed", text } };
  expect(await prepare({ sandbox: "S2" })).toEqual(blocked);
  sandboxOperation.reconnect("S2");
  expect(await prepare({ sandbox: "S2" })).toEqual(ready(commit));

  expect(new Set(logged.map(({ code }) => code))).toEqual(new Set(["sandbox-refused"]));
  logged.length = 0;
  await expectSound();
});

test("a name that `git` refuses is corrected in the target, and another sandbox gets the code", async (t) => {
  const { path, bring, prepare } = await begin(t);
  const file = await git(path, ["rev-parse", "main:code.txt"]);
  const files = await git(path, ["ls-tree", "main"]);
  const tree = await git(path, ["mktree"], `${files}\n100644 blob ${file}\t.git\n`);
  const identity = ["-c", "user.name=x", "-c", "user.email=x@example.invalid"];
  const refused = await git(path, [...identity, "commit-tree", "-p", "main", "-m", "x", tree]);
  await git(path, ["update-ref", "refs/heads/main", refused]);
  await bring(w1);
  const text = `o Git recusa o nome de um arquivo do commit \`${refused.slice(0, 7)}\``;
  expect(await prepare()).toEqual({ kind: "blocked", fact: { code: "path-refused", text } });

  const corrected = await commitOnly(path, "refs/heads/main", {
    "code.txt": "a3",
    ".factory/Dockerfile": "FROM debian:13\n",
  });
  await bring(w1);
  expect(await prepare({ sandbox: "S2" })).toEqual(ready(corrected));
});
