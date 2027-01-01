import { chmod, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runGit } from "@factory/shared/command";
import { assert, expect, test, type TestContext } from "vitest";
import {
  changeExportContractTests,
  changeExportStandIn,
  sampleReference,
} from "../../api-test/change-export.ts";
import { git, refsOf } from "../git.ts";
import { programOf, w1 } from "./engineering.ts";
import { branch, working } from "./working.ts";

changeExportContractTests("stand-in", async () => {
  const standIn = changeExportStandIn();
  const { kept, files, folders, closed } = standIn;
  const [unit, folder] = ["u1", "/home/ana"];
  folders.add(folder);
  const keep = (...all: Parameters<typeof sampleReference>[1][]) =>
    void kept.set(unit, {
      dependsOn: "a1",
      references: all.map((each) => sampleReference(unit, each)),
      missing: [],
    });
  const lose = (missing: string[], ...references: ReturnType<typeof sampleReference>[]) =>
    void kept.set(unit, { dependsOn: "a1", references, missing });
  keep();
  return {
    open: async () => standIn,
    unit,
    folder,
    save: async () => keep({ commit: "c1", role: "progress" }),
    async work() {
      keep(
        { commit: "c1" },
        { commit: "c2", role: "progress" },
        { commit: "c3", role: "loose", incomplete: true },
      );
      return { version: "c1", progress: "c2", loose: "c3" };
    },
    async interrupt() {
      keep(
        { commit: "c1", role: "progress", incomplete: true },
        { commit: "c2", role: "loose", incomplete: true },
      );
      return { emergency: "c1", refused: "c2" };
    },
    lose: async () => lose(["c1"]),
    loseAfterVersion: async () => lose(["c2", "c3"], sampleReference(unit, { commit: "c1" })),
    damage: async () => void kept.set(unit, "unreadable"),
    end: async () => {},
    async openFile(file) {
      const { references } = JSON.parse(files.get(file)!) as {
        references: { name: string; commit: string }[];
      };
      return Object.fromEntries(references.map(({ name, commit }) => [name, commit]));
    },
    read: async (path) => files.get(path),
    write: async (path, content) => void files.set(path, content),
    list: async () => [...files.keys()].map((path) => path.slice(folder.length + 1)),
    forbid: async () => void closed.add(folder),
  };
});

/** An agent works in S1, and there is a folder of the team. */
async function exporting(t: TestContext) {
  const place = await working(t);
  const { commit, inside, preserve, prepare, inspect, provider } = place;
  const folder = join(place.directory, "..", "ana");
  await mkdir(folder);
  const clean = join(place.directory, "..", "clean.git");
  const packs = join(place.folderOf(777), "objects", "pack");
  let untilVersion: readonly string[] = [];
  return {
    ...place,
    folder,
    clean,
    /** A new repository, which gets from GitHub only this commit, opens the file as the guide says. */
    openFile: async (file: string, dependsOn: string) => {
      await mkdir(clean);
      await git(clean, ["init", "--quiet", "--bare"]);
      const target = await provider.repository("acme/shop");
      await git(clean, ["fetch", "--quiet", "--no-tags", target, dependsOn]);
      await git(clean, ["fetch", "--quiet", file, "refs/*:refs/factory-export/*"]);
      await git(clean, ["fsck", "--strict"]);
      return Object.fromEntries(
        (await refsOf(clean)).map((line) => {
          const [name, commit] = line.split(" ") as [string, string];
          return [name.replace("refs/factory-export/", "refs/"), commit];
        }),
      );
    },
    async save() {
      await commit("c1");
      assert.equal((await preserve(1, { final: false })).kind, "preserved");
    },
    async work() {
      const version = await commit("c1");
      assert.equal((await inspect(1)).kind, "acceptable");
      untilVersion = await readdir(packs);
      assert.equal((await prepare({ position: "1" })).kind, "ready");
      const progress = await commit("c2");
      await inside(`git checkout --quiet -b other ${place.start}`);
      const loose = await commit("d1");
      const saved = await preserve(1, { position: "1", final: false });
      assert.equal(saved.kind, "preserved");
      return { version, progress, loose };
    },
    async loseAfterVersion() {
      for (const name of await readdir(packs))
        if (!untilVersion.includes(name)) await rm(join(packs, name), { force: true });
    },
    async interrupt() {
      await inside("git checkout --quiet --orphan strange");
      const refused = await commit("x1");
      assert.equal((await preserve(1, { final: false })).kind, "preserved");
      await inside(`git checkout --quiet ${branch}; echo mine > notes.txt`);
      assert.equal((await preserve(2)).kind, "preserved");
      const emergency = place.changeOf().occurrences[0]!.points.at(-1)!.commit;
      return { emergency, refused };
    },
  };
}

changeExportContractTests("real", async (t) => {
  const place = await exporting(t);
  const { folder } = place;
  return {
    ...place,
    async open() {
      const { changeExport } = await place.restart();
      // As in a line of the CLI without the Controller: nobody called `recover`.
      await rm(join(place.directory, "incoming"), { recursive: true });
      return changeExport;
    },
    unit: w1,
    async lose(isBack) {
      const copy = place.folderOf(777);
      await rm(copy, { recursive: true, force: true });
      if (!isBack) return;
      await mkdir(copy);
      await git(copy, ["init", "--quiet", "--bare"]);
      const target = await place.provider.repository("acme/shop");
      await git(copy, ["fetch", "--quiet", "--no-tags", target, "main"]);
    },
    damage: async () => void place.damageChange(w1),
    async end() {
      await place.module().workUnits.end({ unit: w1, endedAt: "2026-12-26T12:00:00.000Z" });
    },
    read: async (path) => await readFile(path, "utf8").catch(() => undefined),
    write: async (path, content) => await writeFile(path, content),
    list: async () => await readdir(folder),
    async forbid() {
      await chmod(folder, 0o500);
      t.onTestFinished(() => chmod(folder, 0o700));
    },
  };
});

test("a commit that came right before a fall leaves too, with its content, and nothing changes in the Factory", async (t) => {
  const place = await exporting(t);
  const { commit, database, preserve, module, folder, folderOf, start } = place;
  await place.inside("echo '* filter=x diff=x merge=x' > .gitattributes");
  const c1 = await commit("c1");
  database.transaction((db) =>
    db.run(`CREATE TRIGGER fall BEFORE INSERT ON answers
      BEGIN SELECT RAISE(ABORT, 'the process fell'); END`),
  );
  await expect(preserve()).rejects.toThrow("the process fell");
  database.transaction((db) => db.run("DROP TRIGGER fall"));
  const kept = async () => [
    await refsOf(folderOf(777)),
    ...["changes", "answers", "failures"].map((name) => database.read.all(`SELECT * FROM ${name}`)),
  ];
  const before = await kept();

  const answer = await module().changeExport.exportCommits({ unit: w1, into: folder });

  const name = `refs/units/${w1}/${c1}`;
  expect(answer).toEqual({
    kind: "exported",
    file: join(folder, `${w1}.bundle`),
    dependsOn: start,
    references: [{ name, commit: c1, role: "loose", incomplete: true }],
    missing: [],
  });
  expect(await kept()).toEqual(before);
  assert(answer.kind === "exported");
  expect(await place.openFile(answer.file, start)).toEqual({ [name]: c1 });
  expect(await git(place.clean, ["show", `${c1}:code.txt`])).toBe("c1");
});

test("a stop in the middle of an export ends only after the folder is clean", async (t) => {
  const place = await exporting(t);
  const { run, module, folder } = place;
  await place.save();
  let left: Promise<readonly string[]> | undefined;
  run.mockImplementation(async (command) => {
    if (programOf(command) === "bundle")
      left = module()
        .stop()
        .then(() => readdir(folder));
    return await runGit(command);
  });
  const exported = module().changeExport.exportCommits({ unit: w1, into: folder });
  await expect(exported).rejects.toThrow("cannot be read: failed");
  expect(await left).toEqual([]);
});
