import { assert, expect, test } from "vitest";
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
    await expect(preserve()).rejects.toThrow("não foi possível criar o commit de segurança");
    expect([...sandboxPreservation.released]).toEqual([]);
    const said = { act: "commit", detail: expect.stringMatching(new RegExp(`${name}$`)) as string };
    expect(logged.splice(0)).toMatchObject([said, said, said]);
    await inside(end);
  }

  // A file without the encoding that it should have is not a reason to refuse all.
  await inside(`echo plain > plain.u16; git init --quiet "$(printf 'a\\nb')"`);
  expect(await preserve()).toEqual({ kind: "preserved" });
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
  const { inside, preserve, restart, database, sandboxPreservation, keptIn, expectSound } = place;
  await inside("echo mine > code.txt");
  const owing = () => database.read.one("SELECT is_owing FROM changes")!["is_owing"];
  const release = sandboxPreservation.release.bind(sandboxPreservation);
  const seen: unknown[] = [];
  sandboxPreservation.release = async () => {
    seen.push(owing(), await keptIn(lastOf(place).commit));
    throw new Error("the Controller fell");
  };
  await expect(preserve()).rejects.toThrow("fell");
  expect(seen).toEqual([1, true]);

  sandboxPreservation.release = release;
  const { commit } = lastOf(place);
  (await restart()).start();
  expect(await preserve()).toEqual({ kind: "preserved" });
  expect([...sandboxPreservation.released]).toEqual(["S1"]);
  expect(owing()).toBe(0);
  const { points } = place.changeOf().occurrences[0]!;
  assert.deepEqual(
    points.map((each) => each.commit),
    [commit],
  );
  await expectSound();
});
