import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { assert, expect, test, type TestContext } from "vitest";
import { temporaryFolder } from "../folder.ts";
import { commitOnly, git, type InGit, refsOf } from "../git.ts";
import { engineeringFor, w1 } from "./engineering.ts";
import { sandboxesOf } from "./sandboxes.ts";

const activity = { unit: w1, run: "r1", position: "0", attempt: 1 };
const request = { ...activity, sandbox: "S1", mayModify: true };
const branch = "factory/42-9f3a1c2e";

/** W1 has the code of `main` in S1. */
async function begin(t: TestContext, files: Record<string, InGit> = { "code.txt": "a1\n" }) {
  const place = await engineeringFor(t);
  const { path } = await place.publish("acme/shop", 777);
  const all = { ...files, ".factory/Dockerfile": "FROM debian:13\n" };
  const start = await commitOnly(path, "refs/heads/main", all);
  await place.register(w1);
  place.module().start();
  const sandboxes = sandboxesOf(place);
  const { answered, inside } = sandboxes;
  assert("commit" in (await place.bring(w1)));
  const prepare = (other: Partial<typeof request> = {}) =>
    answered(place.module().changeAroundActivity.prepare({ ...request, ...other }));
  assert.equal((await prepare()).kind, "ready");
  return {
    ...place,
    ...sandboxes,
    start,
    prepare,
    inspect: (delivery: number, other: Partial<typeof request> = {}) =>
      answered(place.module().changeAroundActivity.inspect({ ...request, ...other, delivery })),
    /** The agent changes a file, and makes a commit with all that there is. */
    commit: async (text: string, options = "") =>
      await inside(
        `echo ${text} > code.txt; git add -A 2> ../out; git commit --quiet ${options} -m ${text}; git rev-parse HEAD`,
      ),
    /** A branch of the Work with only one commit, without anything before it. */
    commitAlone: async (text: string) =>
      await inside(`git checkout --quiet --orphan alone; git branch --quiet -D ${branch}
        git branch -m ${branch}; echo ${text} > code.txt; git add -A
        git commit --quiet -m ${text}; git rev-parse HEAD`),
    keptIn: async (commit: string) =>
      (await refsOf(place.folderOf(777))).includes(`refs/units/${w1}/${commit} ${commit}`),
  };
}

const acceptable = (version: string | null) => ({
  kind: "acceptable",
  version,
  change: { produced: version !== null, exists: version !== null, hasPullRequest: false },
});
const integrityLost = (code: string) => ({ kind: "integrity-lost", fact: { code } });
const onlyHere = (folder: string) =>
  `The files in these folders are not in your commits, because each folder has a Git repository of its own: \`${folder}\`. To keep them, delete the \`.git\` of the folder, run \`git rm -r --cached --ignore-unmatch\` on the folder, and commit its files: \`git add\` skips the ones that a .gitignore covers. If you do not need them, delete the folder. If it is a submodule, bring it with \`git submodule update --init\`, and leave it clean, at a commit that its own repository has.`;
const correctable = (...codes: readonly string[]) => ({
  kind: "correctable",
  reasons: codes.map((code) => ({ code })),
});

test("the same delivery has the same answer, also without the sandbox and after a restart", async (t) => {
  const { commit, inspect, vanish, restart, versionsOf, expectSound } = await begin(t);
  const c1 = await commit("c1");
  expect(await inspect(1)).toEqual(acceptable(c1));
  const c2 = await commit("c2");
  expect(await inspect(1)).toEqual(acceptable(c1));
  expect(await inspect(2)).toEqual(acceptable(c2));
  await commit("c3");
  vanish("S1");
  (await restart()).start();
  expect(await inspect(1)).toEqual(acceptable(c1));
  expect(await inspect(3)).toEqual({ kind: "not-inspectable" });
  expect(versionsOf(w1)).toEqual([c1, c2]);
  await expectSound();
});

test("a delivery that changes nothing has no version, and the next with the code of the last one has the same", async (t) => {
  const { commit, inspect, versionsOf, expectSound } = await begin(t);
  expect(await inspect(1)).toEqual(acceptable(null));
  const c1 = await commit("c1");
  expect(await inspect(2)).toEqual(acceptable(c1));
  expect(await inspect(3)).toEqual(acceptable(c1));
  expect(versionsOf(w1)).toEqual([c1]);
  await expectSound();
});

test("after a delivery that was accepted, the next is judged as any other, and the next activity gets the last version", async (t) => {
  const { commit, inside, inspect, prepare, versionsOf, expectSound } = await begin(t);
  const c1 = await commit("c1");
  await inspect(1);
  await inside("echo more > code.txt");
  expect(await inspect(2)).toMatchObject(correctable("uncommitted-changes"));
  const c2 = await commit("c2", "--amend");
  expect(await inspect(3)).toEqual(acceptable(c2));
  expect(versionsOf(w1)).toEqual([c1, c2]);
  const next = await prepare({ position: "1", sandbox: "S2" });
  expect(next).toMatchObject({ checkouts: [{ commit: c2 }], change: { currentCommit: c2 } });
  expect(await inspect(1, { position: "1", sandbox: "S2" })).toEqual(acceptable(c2));
  expect(versionsOf(w1)).toEqual([c1, c2]);
  await expectSound();
});

test("a history without the start is kept, refused, and the next sandbox gets what was good before it", async (t) => {
  const place = await begin(t);
  const { commit, commitAlone, inspect, prepare, keptIn, versionsOf, vanish, expectSound } = place;
  const c1 = await commit("c1");
  await inspect(1);
  const x1 = await commitAlone("x1");
  const lost = await inspect(2);
  expect(lost).toMatchObject(integrityLost("unrelated-history"));
  expect(await inspect(2)).toEqual(lost);
  expect(await keptIn(x1)).toBe(true);
  expect(versionsOf(w1)).toEqual([c1]);

  vanish("S1");
  const next = await prepare({ attempt: 2, sandbox: "S2" });
  expect(next).toMatchObject({ kind: "ready", checkouts: [{ commit: c1 }] });
  assert(next.kind === "ready");
  const refused = next.recovery.find(({ code }) => code === "commits-refused");
  expect(refused?.text).toContain(x1.slice(0, 7));
  await expectSound();
});

test("an activity that may only read is compared with the code that it got, also in the sandbox of another", async (t) => {
  const { commit, inside, inspect, prepare, versionsOf, vanish, expectSound } = await begin(t);
  const c1 = await commit("c1");
  await inspect(1);
  const reader = { position: "1", mayModify: false };
  expect(await prepare(reader)).toMatchObject({ checkouts: [{ commit: c1 }] });
  expect(await inspect(1, reader)).toEqual(acceptable(c1));

  await inside("echo x > code.txt");
  expect(await inspect(2, reader)).toMatchObject(integrityLost("content-changed"));
  const c2 = await commit("c2");
  expect(await inspect(3, reader)).toMatchObject(integrityLost("content-changed"));
  await inside(`git checkout --quiet --detach ${c1}`);
  expect(await inspect(4, reader)).toMatchObject(integrityLost("content-changed"));
  expect(versionsOf(w1)).toEqual([c1]);

  vanish("S1");
  const next = await prepare({ ...reader, attempt: 2, sandbox: "S2" });
  expect(next).toMatchObject({ checkouts: [{ commit: c1 }] });
  assert(next.kind === "ready");
  const [c1Short, c2Short] = [c1.slice(0, 7), c2.slice(0, 7)];
  expect(next.recovery.map(({ text }) => text)).toEqual([
    `These commits were refused, and they are not here: ${c2Short}. The code is at commit ${c1Short}. This task may only read the code.`,
  ]);
  await expectSound();
});

test("what the agent left in another branch comes too, and goes to the next sandbox outside the branch", async (t) => {
  const { commit, inside, inspect, prepare, versionsOf, expectSound } = await begin(t);
  const c1 = await commit("c1");
  await inside("git checkout --quiet -b other HEAD~1");
  const x1 = await commit("x1");
  expect(await inspect(1)).toMatchObject(correctable("not-on-branch"));
  expect(versionsOf(w1)).toEqual([]);

  const next = await prepare({ attempt: 2, sandbox: "S2" });
  expect(next).toMatchObject({ checkouts: [{ commit: c1 }] });
  const look = `git rev-parse HEAD refs/factory/loose/${x1}`;
  expect(await inside(look, "S2")).toBe(`${c1}\n${x1}`);
  await expectSound();
});

test("a commit of the Factory is corrected, also with other words, and only another one in its place is", async (t) => {
  const { commit, inside, inspect, versionsOf, expectSound } = await begin(t);
  await inside(`echo saved > saved.txt; git add -A
    git commit --quiet -m other --author='Factory <factory@users.noreply.invalid>'`);
  expect(await inspect(1)).toMatchObject(correctable("emergency-commit"));
  await inside("git commit --quiet --amend -m mine");
  await commit("c1");
  expect(await inspect(2)).toMatchObject(correctable("emergency-commit"));
  await inside("git reset --quiet --soft origin/main");
  const c2 = await commit("c2");
  expect(await inspect(3)).toEqual(acceptable(c2));
  expect(versionsOf(w1)).toEqual([c2]);
  await expectSound();
});

test("a file that the checkout converts, or that only another commit would, is not a change", async (t) => {
  const { commit, inside, inspect, expectSound } = await begin(t, {
    ".gitattributes": "* text\n*.bat eol=crlf\nid.txt ident\n*.u16 working-tree-encoding=UTF-16\n",
    "code.txt": "a1\n",
    "crlf.txt": "one\r\ntwo\r\n",
    "run.bat": "one\ntwo\n",
    "id.txt": "$Id$\n",
    "wide.u16": "x\n",
  });
  expect(await inside("git status --porcelain 2> ../out")).not.toBe("");
  expect(await inspect(1, { mayModify: true })).toEqual(acceptable(null));
  await inside("printf 'one\\r\\nthree\\r\\n' > crlf.txt; printf 'one\\r\\n' > run.bat; rm id.txt");
  const answer = await inspect(2);
  assert(answer.kind === "correctable");
  expect(answer.reasons.map(({ text }) => text)).toEqual([
    "These files have changes that are not committed: `crlf.txt`, `id.txt`, `run.bat`. Commit or undo them. `git status` may not show all of them.",
  ]);
  await inside("git checkout --quiet . 2> ../out");
  const c1 = await commit("c1");
  expect(await inspect(3)).toEqual(acceptable(c1));
  await expectSound();
});

test("nothing that the agent set for `git` runs or counts, and nothing that it hid is lost", async (t) => {
  const { inside, inspect, expectSound } = await begin(t, {
    "code.txt": "a1\n",
    "lib/vendor": { submodule: "1".repeat(40) },
    ".gitattributes": "*.txt filter=mark diff=mark merge=mark\n",
  });
  await inside(`git config user.name 'Another'
    mark='touch "$HOME/ran"'; mkdir -p ../home hooks .git/info .git/hooks
    printf '#!/bin/sh\\n%s\\n' "$mark" > .git/hooks/post-index-change
    cp .git/hooks/post-index-change .git/hooks/reference-transaction
    chmod +x .git/hooks/*
    echo hidden > code.txt; git add code.txt; git commit --quiet -m c1
    git config core.fsmonitor "$mark; false"
    git config filter.mark.clean "$mark; cat"; git config filter.mark.smudge "$mark; cat"
    git config diff.mark.textconv "$mark; cat"; git config diff.external "$mark"
    git config core.excludesFile "$PWD/.git/all"; echo '*' > .git/all
    echo '*' > .git/info/exclude; echo '* -diff' > .git/info/attributes
    git config --global core.excludesFile "$PWD/.git/all"
    mkdir -p "$HOME/.config/git"; echo '*' > "$HOME/.config/git/ignore"
    echo forgotten > lib/vendor/work.txt; echo later > ação.txt
    mkdir nested; git init --quiet nested; touch nested/work.txt; rm -f "$HOME/ran"`);
  const answer = await inspect(1);
  assert(answer.kind === "correctable");
  expect(answer.reasons.map(({ text }) => text)).toEqual([
    "These new files are not committed, and no .gitignore covers them: `ação.txt`, `lib/vendor/work.txt`. Commit, ignore or delete them.",
    onlyHere("nested/"),
  ]);
  await inside("rm -r nested ação.txt lib/vendor/work.txt hooks");
  expect(await inspect(2)).toMatchObject({ kind: "acceptable" });
  expect(await inside("ls -A ../home")).toBe(".config\n.gitconfig");
  await expectSound();
});

test("what is only in the index is not in a commit either", async (t) => {
  const { inside, inspect, expectSound } = await begin(t);
  await inside("echo staged > code.txt; git add code.txt; echo a1 > code.txt");
  expect(await inspect(1)).toMatchObject(correctable("uncommitted-changes"));
  await inside(
    "git reset --quiet; git rm --quiet --cached code.txt; mkdir -p .git/info; echo '*' > .git/info/exclude",
  );
  expect(await inspect(2)).toMatchObject(correctable("uncommitted-changes"));
  await inside("git reset --quiet");
  expect(await inspect(3)).toEqual(acceptable(null));
  await expectSound();
});

test("a commit is read as it is, and not as the one that the agent put in its place", async (t) => {
  const { commit, inside, inspect, folderOf, expectSound } = await begin(t);
  const c1 = await commit("c1");
  const good = await commit("good");
  await inside(`git reset --quiet --hard ${c1}; git replace ${c1} ${good}`);
  expect(await inspect(1)).toEqual(acceptable(c1));
  await expectSound();
  expect(await git(folderOf(777), ["show", `${c1}:code.txt`])).toBe("c1");
});

test("without a commit, and without the branch, it is told to go back", async (t) => {
  const { commit, inside, inspect, expectSound } = await begin(t);
  await inside(`git checkout --quiet --orphan none; git branch --quiet -D ${branch}`);
  expect(await inspect(1)).toMatchObject(correctable("not-on-branch", "untracked-files"));
  await inside(`git branch -M ${branch}`);
  const x1 = await commit("x1");
  expect(x1).toHaveLength(40);
  expect(await inspect(2)).toMatchObject(integrityLost("unrelated-history"));
  await expectSound();
});

test("a sandbox that does not answer is not judged, and the same delivery is, when it does", async (t) => {
  const place = await begin(t);
  const { commit, inspect, sandboxOperation, sandboxSituation, versionsOf } = place;
  const c1 = await commit("c1");
  sandboxOperation.disconnect("S1");
  sandboxSituation.situations.set("S1", { kind: "verifying" });
  await expect(inspect(1)).rejects.toThrow("was not checked: o ambiente não responde");
  expect(versionsOf(w1)).toEqual([]);
  sandboxOperation.reconnect("S1");
  expect(await inspect(1)).toEqual(acceptable(c1));
  await place.expectSound();
});

test("with work kept, a repository that is gone is not copied again: it is told", async (t) => {
  const { commit, inspect, prepare, module, folderOf, answered } = await begin(t);
  const c1 = await commit("c1");
  await inspect(1);
  await rm(folderOf(777), { recursive: true });
  const damaged = { kind: "blocked", fact: { code: "version-damaged" } };
  const { changeAroundActivity } = module();
  expect(await prepare({ position: "1", sandbox: "S2" })).toMatchObject(damaged);
  const again = { ...activity, position: "1", request: 9 };
  expect(await answered(changeAroundActivity.effectiveDeclaration(again))).toMatchObject(damaged);
  const copy = { unit: w1, repository: "acme/shop", commit: c1, into: "/nowhere" };
  await expect(changeAroundActivity.copyCode(copy)).rejects.toThrow("is gone");
  expect(await readdir(join(folderOf(777), ".."))).toEqual([]);
});

test("the commits of the branch come, also when HEAD is where the Installation already has", async (t) => {
  const { commit, inside, inspect, prepare, vanish, expectSound } = await begin(t);
  await commit("c1");
  await inside("git checkout --quiet --detach origin/main");
  expect(await inspect(1)).toMatchObject(correctable("not-on-branch"));
  await inside(`git checkout --quiet ${branch}`);
  const c2 = await commit("c2");
  await inside("git checkout --quiet --detach HEAD~1");
  expect(await inspect(2)).toMatchObject(correctable("not-on-branch"));
  vanish("S1");
  const next = await prepare({ attempt: 2, sandbox: "S2" });
  expect(next).toMatchObject({ checkouts: [{ commit: c2 }] });
  await expectSound();
});

const as = "-c user.name=x -c user.email=x@example.invalid";

test("a repository inside the code is never accepted without its files, and what the agent reads solves it", async (t) => {
  const { commit, inside, inspect, prepare, folderOf, expectSound } = await begin(t);
  await inside(`mkdir web; git init --quiet web; echo x > web/page.html; cd web
    git add page.html; git ${as} commit --quiet -m web`);
  const wrong = {
    kind: "correctable",
    reasons: [{ code: "untracked-files", text: onlyHere("web/") }],
  };
  expect(await inspect(1)).toEqual(wrong);
  await commit("c1");
  expect(await inspect(2)).toEqual(wrong);
  // In another sandbox, the folder is empty.
  await prepare({ attempt: 2, sandbox: "S2" });
  expect(await inside("ls web", "S2")).toBe("");
  expect(await inspect(1, { attempt: 2, sandbox: "S2" })).toEqual(wrong);

  await inside("rm -rf web/.git; git rm -r --quiet --cached --ignore-unmatch web");
  const c2 = await commit("c2");
  expect(await inspect(3)).toEqual(acceptable(c2));
  expect(await git(folderOf(777), ["show", `${c2}:web/page.html`])).toBe("x");
  await expectSound();
});

test("what the agent did in a submodule is not accepted while only the sandbox has it", async (t) => {
  const directory = await temporaryFolder(t);
  await git(directory, ["init", "--quiet", "--bare"]);
  const lib = await commitOnly(directory, "refs/heads/main", { "lib.txt": "1" });
  const { commit, inside, inspect, prepare, expectSound } = await begin(t, {
    ".gitmodules": `[submodule "a lib"]\n\tpath = a lib\n\turl = https://example.invalid/lib.git\n`,
    "a lib": { submodule: lib },
    "code.txt": "a1\n",
  });
  await inside(`git clone --quiet --branch main '${directory}' 'a lib'`);
  expect(await inspect(1)).toEqual(acceptable(null));
  const wrong = { kind: "correctable", reasons: [{ text: onlyHere("a lib/") }] };
  await inside("echo 2 > 'a lib/more.txt'");
  expect(await inspect(2)).toMatchObject(wrong);
  await inside(`cd 'a lib'; git add more.txt; git ${as} commit --quiet -m more`);
  const c1 = await commit("c1");
  expect(await inspect(3)).toMatchObject(wrong);
  // In another sandbox, the folder is empty.
  const other = { attempt: 2, sandbox: "S2" };
  await prepare(other);
  expect(await inspect(1, other)).toMatchObject(wrong);
  await inside("git -C 'a lib' push --quiet origin HEAD:main");
  expect(await inspect(4)).toEqual(acceptable(c1));
  // A repository that somebody else has is not a submodule only because of that.
  await inside(`git clone --quiet --branch main '${directory}' copied`);
  await commit("c2");
  expect(await inspect(5)).toMatchObject({ reasons: [{ text: onlyHere("copied/") }] });
  await inside(`rm -rf copied; git reset --quiet --hard ${c1}`);
  expect(await inspect(6)).toEqual(acceptable(c1));
  // Nobody has to bring what was already accepted.
  const next = { position: "1", sandbox: "S2" };
  expect(await prepare(next)).toMatchObject({ kind: "ready", checkouts: [{ commit: c1 }] });
  expect(await inspect(1, next)).toEqual(acceptable(c1));
  await expectSound();
});

test("a sandbox that is not at the code of the next activity is changed for another", async (t) => {
  const { commit, inside, inspect, prepare, expectSound } = await begin(t);
  const c1 = await commit("c1");
  await inspect(1);
  await inside("git reset --quiet --hard origin/main");
  expect(await inspect(2)).toEqual(acceptable(c1));
  const reader = { position: "1", mayModify: false };
  expect(await prepare(reader)).toMatchObject({ kind: "sandbox-unusable" });
  const other = { ...reader, attempt: 2, sandbox: "S2" };
  expect(await prepare(other)).toMatchObject({ checkouts: [{ commit: c1 }] });
  expect(await inspect(1, other)).toEqual(acceptable(c1));
  await expectSound();
});

test("an activity that may only read loses nothing for what it did not change, and is told only what is true", async (t) => {
  const { inside, inspect, prepare, vanish, expectSound } = await begin(t);
  const reader = { position: "1", mayModify: false };
  await prepare(reader);
  await inside(`mkdir coverage; echo x > coverage/index.html
    echo x > code.txt; git stash --quiet; git checkout --quiet --detach`);
  const toCorrect = await inspect(1, reader);
  assert(toCorrect.kind === "correctable");
  expect(toCorrect.reasons.map(({ text }) => text)).toEqual([
    `HEAD is not on the branch \`${branch}\`. Go back to it.`,
    "These new files are not committed, and no .gitignore covers them: `coverage/index.html`. Delete them.",
    "There is a stash. Drop it.",
  ]);
  await inside(`git stash drop --quiet; rm -r coverage; git checkout --quiet ${branch}`);
  expect(await inspect(2, reader)).toEqual(acceptable(null));

  await inside("echo x > code.txt; git checkout --quiet --detach");
  expect(await inspect(3, reader)).toMatchObject(integrityLost("content-changed"));
  vanish("S1");
  const next = await prepare({ ...reader, attempt: 2, sandbox: "S2" });
  expect(next).toMatchObject({ kind: "ready", recovery: [] });
  await expectSound();
});

test("one that only looks at an older commit goes back, and that commit is not refused", async (t) => {
  const { commit, inside, inspect, prepare, vanish, expectSound } = await begin(t);
  const c1 = await commit("c1");
  await inspect(1);
  await commit("c2", "--amend");
  await inspect(2);
  const reader = { position: "1", mayModify: false };
  await prepare(reader);
  // Accepted before, and no longer behind the branch.
  await inside(`git checkout --quiet --detach ${c1}`);
  expect(await inspect(3, reader)).toMatchObject(correctable("not-on-branch"));
  await inside("git checkout --quiet --detach origin/main");
  const text = `HEAD is not on the branch \`${branch}\`. Go back to it.`;
  expect(await inspect(1, reader)).toEqual({
    kind: "correctable",
    reasons: [{ code: "not-on-branch", text }],
  });
  await inside("echo x > code.txt");
  expect(await inspect(2, reader)).toMatchObject(integrityLost("content-changed"));
  vanish("S1");
  expect(await prepare({ ...reader, attempt: 2, sandbox: "S2" })).toMatchObject({ recovery: [] });
  await expectSound();
});

test("a name with a line separator is a name like any other", async (t) => {
  const { inside, inspect, expectSound } = await begin(t);
  await inside("touch \"$(printf 'a\\342\\200\\250b.txt')\" \"$(printf 'a\\342\\200\\251c.txt')\"");
  const answer = await inspect(1);
  assert(answer.kind === "correctable");
  expect(answer.reasons[0]!.text).toContain("`a b.txt`, `a c.txt`");
  await expectSound();
});

test("a pick that has more to apply is not finished, although nothing is changed", async (t) => {
  const { commit, inside, inspect, expectSound } = await begin(t);
  const others = [];
  for (const name of ["one", "two", "three"]) others.push(await commit(name));
  await inside(`git reset --quiet --hard origin/main; echo mine > code.txt; git commit --quiet -am mine
    git cherry-pick ${others.join(" ")} > ../out 2>&1 || true
    echo solved > code.txt; git commit --quiet -am solved`);
  expect(await inside("git status --porcelain")).toBe("");
  expect(await inspect(1)).toMatchObject(correctable("operation-in-progress"));
  await expectSound();
});
