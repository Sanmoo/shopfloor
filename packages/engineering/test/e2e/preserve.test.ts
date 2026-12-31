import { assert, expect, test, vi } from "vitest";
import { git } from "../git.ts";
import { w1 } from "./engineering.ts";
import { branch, type Working, working } from "./working.ts";

const lastOf = ({ changeOf }: Working) => changeOf().occurrences.at(-1)!.points.at(-1)!;

test("every file comes back as it was, whatever it is, and the agent's own index stays", async (t) => {
  const place = await working(t, {
    ".gitattributes":
      "* text=auto\n*.bat eol=crlf\nid.txt ident\n*.u16 working-tree-encoding=UTF-16\n*.ps1 working-tree-encoding=UTF-16LE\n",
    ".gitignore": "*.log\n",
    "becomes-folder": "x",
    "becomes-file/x": "x",
    "becomes-link/x": "x",
    "gone/x": "x",
    "id.txt": "$Id$\n",
    "lib/empty": { submodule: "1".repeat(40) },
    "lib/used": { submodule: "2".repeat(40) },
    link: { link: "code.txt" },
    "not-touched.bat": "one\ntwo\n",
    "run.sh": { executable: "ls" },
    "was-text": "x",
  });
  const { inside, filesIn, preserve, prepare, vanish, folderOf, changeOf, expectSound } = place;
  await inside(`rm becomes-folder; mkdir becomes-folder; echo 1 > becomes-folder/x
    rm -r becomes-file; echo 1 > becomes-file
    mv becomes-link moved; ln -s moved becomes-link
    rm -r gone; chmod -x run.sh; rm link; ln -s /nowhere/else link
    rm was-text; ln -s /etc/passwd was-text
    printf 'a\\r\\nb\\r\\n' > crlf.bat; printf 'a\\r\\nb\\n' > mixed.txt; : > empty.txt
    printf '\\377\\376a\\000' > wide.u16; printf 'a\\000b\\000' > no-mark.ps1; printf '\\000\\377\\r\\n' > data.bin
    echo forced > forced.log; git add --force forced.log; echo lost > ignored.log
    echo staged > staged.txt; git add staged.txt; echo later > staged.txt; chmod +x staged.txt
    echo 1 > ' a "quoted" \\back[x]*?.txt'; echo 1 > "$(printf 'new\\nline\\ttab\\001')"; echo 1 > ./--all
    echo 1 > ':(top)x'; echo 1 > "$(printf 'not-utf8-\\351')"; mkdir "$(printf 'fol\\nder')"
    echo 1 > "$(printf 'fol\\nder/x')"; echo 1 > lib/used/work.txt`);
  const files = await filesIn("S1");
  const index = await inside("git ls-files --stage; git status --porcelain --ignored");

  expect(await preserve()).toEqual({ kind: "preserved" });
  expect(await filesIn("S1")).toBe(files);
  expect(await inside("git ls-files --stage; git status --porcelain --ignored")).toBe(index);
  expect(changeOf().occurrences[0]!.losses).toEqual([]);
  vanish("S1");
  expect(await prepare({ attempt: 2, sandbox: "S2" })).toMatchObject({ kind: "ready" });
  const ignored = /^.*\.\/ignored\.log.*\n/gm;
  expect(files).toMatch(ignored);
  expect(await filesIn("S2")).toBe(files.replace(ignored, ""));

  // What nobody touched is not in the commit, and the submodule that nobody used is still one.
  const { commit, isEmergency } = lastOf(place);
  expect(isEmergency).toBe(true);
  const changed = await git(folderOf(777), ["diff", "--name-only", `${commit}~`, commit]);
  expect(changed).not.toMatch(/not-touched|id\.txt|lib\/empty/);
  expect(await git(folderOf(777), ["ls-tree", commit, "lib/empty"])).toContain("160000");
  await expectSound();
});

test("the files are saved only when `git` can keep every one, also when HEAD is not at a commit", async (t) => {
  const place = await working(t, {
    ".gitattributes": "*.u16 working-tree-encoding=UTF-16\n",
    "code.txt": "a1\n",
    "docs/x": "a1\n",
  });
  const { inside, inspect, preserve, prepare, vanish, sandboxPreservation, logged, start } = place;
  await inside(`git checkout --quiet --orphan none; git branch --quiet -D ${branch}
    echo mine > code.txt`);
  // `git` goes on after each one of these, as if there was nothing there.
  for (const [name, begin, end] of [
    [".GIT/x", "mkdir .GIT; echo x > .GIT/x", "rm -r .GIT"],
    ["shut/", "mkdir shut; echo x > shut/x; chmod 000 shut", "chmod 700 shut"],
    ["docs/x", "echo mine > docs/x; chmod 600 docs", "chmod 700 docs"],
  ] as const) {
    await inside(begin);
    const text = `não foi possível criar o commit de segurança, por causa de \`${name}\``;
    const cause = { code: "emergency-commit-failed", text };
    const risk = { cause, atRisk: [], dataMissing: true };
    expect(await preserve()).toMatchObject({ kind: "not-preserved", risk });
    expect([...sandboxPreservation.released]).toEqual([]);
    expect(sandboxPreservation.episodes.size).toBe(1);
    const said = { act: "commit", detail: expect.stringMatching(new RegExp(`${name}$`)) as string };
    expect(logged.splice(0)).toMatchObject([said, said, said]);
    await inside(end);
  }

  // A file without the encoding that it should have is not a reason to refuse all.
  await inside(`echo plain > plain.u16; git init --quiet "$(printf 'a\\nb')"`);
  expect(await preserve()).toEqual({ kind: "preserved" });
  expect(sandboxPreservation.episodes.size).toBe(0);
  const nested = { total: 1, names: ['"a\\nb/"'] };
  expect(place.changeOf().occurrences[0]!.losses).toMatchObject([{ nested }]);
  vanish("S1");
  const { commit } = lastOf(place);
  expect(await prepare({ attempt: 2, sandbox: "S2" })).toMatchObject({ checkouts: [{ commit }] });
  const look = "cat code.txt docs/x shut/x; git show HEAD:plain.u16; git rev-parse HEAD~";
  expect(await inside(look, "S2")).toBe(`mine\nmine\nx\nplain\n${start}`);
  // It is told to who delivers too.
  await inside("chmod 600 docs; mkdir out; chmod 000 out", "S2");
  const answer = await inspect(1, { attempt: 2, sandbox: "S2" });
  await inside("chmod 700 docs out", "S2");
  assert(answer.kind === "correctable");
  expect(answer.reasons.map(({ text }) => text)).toEqual([
    expect.stringContaining("not committed: `docs/x`. "),
    expect.stringContaining("no .gitignore covers them: `out/`. "),
    expect.stringContaining("The factory made the commit"),
  ]);
  await place.expectSound();
});

test("what was left running after the delivery stays aside, and what a reader wrote is refused", async (t) => {
  const place = await working(t);
  const { commit, inside, inspect, preserve, prepare, vanish, versionsOf, changeOf, expectSound } =
    place;
  const c1 = await commit("c1");
  await inspect(1);
  await inside("echo late > code.txt");
  expect(await preserve(1, { nothingRan: true })).toEqual({ kind: "preserved" });
  expect(versionsOf(w1)).toEqual([c1]);
  const [loose] = changeOf().loose;
  vanish("S1");

  const reader = { position: "1", sandbox: "S2", mayModify: false };
  expect(await prepare(reader)).toMatchObject({ checkouts: [{ commit: c1 }] });
  expect(await inside(`git show refs/factory/loose/${loose}:code.txt`, "S2")).toBe("late");
  await inside("echo x > code.txt", "S2");
  expect(await preserve(1, reader)).toEqual({ kind: "preserved" });
  expect(lastOf(place)).toMatchObject({ refusal: "content-changed", isEmergency: true });
  expect(versionsOf(w1)).toEqual([c1]);
  await expectSound();
});

test("the sandbox is let go of only when all is recorded, and a fall right after it leaves that owed", async (t) => {
  const place = await working(t);
  const { inside, preserve, restart, database, sandboxPreservation, keptIn, expectSound, logged } =
    place;
  await inside("echo mine > code.txt");
  const owing = () => database.read.one("SELECT is_owing FROM changes")!["is_owing"];
  const release = sandboxPreservation.release.bind(sandboxPreservation);
  const seen: unknown[] = [];
  sandboxPreservation.release = async () => {
    seen.push(owing(), await keptIn(lastOf(place).commit));
    throw new Error("the Controller fell");
  };
  await expect(preserve()).rejects.toThrow("fell");
  // The work loop may have tried too.
  expect(seen.slice(0, 2)).toEqual([1, true]);

  sandboxPreservation.release = release;
  const { commit } = lastOf(place);
  await restart();
  logged.length = 0;
  place.module().start();
  // The work loop pays it, without anybody asking.
  await vi.waitFor(() => expect(owing()).toBe(0));
  expect([...sandboxPreservation.released]).toEqual(["S1"]);
  expect(await preserve()).toEqual({ kind: "preserved" });
  const { points } = place.changeOf().occurrences[0]!;
  assert.deepEqual(
    points.map((each) => each.commit),
    [commit],
  );
  await expectSound();
});

test("what was seen and did not come is at risk until it comes, or is told as lost, and nothing else is", async (t) => {
  const place = await working(t);
  const { commit, inside, inspect, preserve, prepare, changeOf, vanish, versionsOf } = place;
  const { sandboxOperation, sandboxSituation, sandboxPreservation, restart, logged } = place;
  const c1 = await commit("c1");
  await inspect(1);
  // Something that was left running, after the accepted delivery.
  const c2 = await inside(`echo c2 > code.txt; git commit --quiet --all \
    -m "$(printf 'ajusta o \`parser\`\\n\\nmais')"; git rev-parse HEAD`);
  const take = sandboxOperation.takeFile.bind(sandboxOperation);
  sandboxOperation.takeFile = async () => ({ kind: "missing" });
  const nothingRan = true;
  const risk = {
    cause: { code: "sandbox-silent", text: "o ambiente não responde" },
    safePoint: c1,
    atRisk: [{ code: "commit", text: `\`${c2.slice(0, 7)}\` ajusta o parser` }],
    dataMissing: false,
  };
  expect(await preserve(1, { nothingRan })).toMatchObject({ kind: "not-preserved", risk });
  expect(logged.splice(0)).toHaveLength(3);

  // It is not forgotten: silent, after a restart, or both.
  sandboxOperation.disconnect("S1");
  sandboxSituation.situations.set("S1", { kind: "verifying" });
  (await restart()).start();
  expect(await preserve(1, { nothingRan })).toMatchObject({ kind: "not-preserved", risk });
  const [episode] = changeOf().episodes;
  expect(sandboxPreservation.episodes).toEqual(new Map([["S1", episode!.id]]));
  expect(sandboxPreservation.released.size).toBe(0);

  sandboxOperation.takeFile = take;
  vanish("S1");
  expect(await preserve(1, { nothingRan })).toEqual({ kind: "loss-recorded" });
  const commits = [{ commit: c2, subject: "ajusta o `parser`" }];
  expect(changeOf().occurrences[0]!.losses).toMatchObject([{ commits, isDataMissing: false }]);
  expect(versionsOf(w1)).toEqual([c1]);
  expect(sandboxPreservation.episodes.size).toBe(0);
  expect([...sandboxPreservation.released]).toEqual(["S1"]);
  expect(await prepare({ attempt: 2, sandbox: "S2" })).toMatchObject({
    checkouts: [{ commit: c1 }],
    recovery: [
      { code: "restored" },
      { code: "commits-lost", text: `These commits were lost: ${c2.slice(0, 7)}.` },
    ],
  });
  await place.expectSound();
});

test("what came before a fall is not lost with the sandbox", async (t) => {
  const place = await working(t);
  const { commit, inside, preserve, prepare, changeOf, vanish, restart, database } = place;
  const c1 = await commit("c1");
  await inside("echo later > code.txt");
  database.transaction((db) =>
    db.run(`CREATE TRIGGER fall BEFORE INSERT ON answers
      BEGIN SELECT RAISE(ABORT, 'the process fell'); END`),
  );
  await expect(preserve()).rejects.toThrow("the process fell");
  expect(changeOf().occurrences[0]!.points).toEqual([]);
  database.transaction((db) => db.run("DROP TRIGGER fall"));
  vanish("S1");
  (await restart()).start();

  // It cannot tell that there was nothing else, and what it has comes back.
  expect(await preserve()).toEqual({ kind: "loss-recorded" });
  const { commit: last, isEmergency } = lastOf(place);
  expect(isEmergency).toBe(true);
  expect(await git(place.folderOf(777), ["rev-parse", `${last}~`])).toBe(c1);
  const losses = [{ commits: [], isDataMissing: true }];
  expect(changeOf()).toMatchObject({ occurrences: [{ losses }], episodes: [], looks: [] });
  await prepare({ attempt: 2, sandbox: "S2" });
  expect(await inside("cat code.txt", "S2")).toBe("later");
  await place.expectSound();
});
