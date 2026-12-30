import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { glob, mkdir, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { scenarios } from "@factory/shared/scenarios";
import { assert, expect, type TestContext } from "vitest";
import { commitTo, git, refsOf } from "../git.ts";
import { engineeringFor, w1 } from "./engineering.ts";

/** What a program that was killed leaves, each in a place of its own. */
const halves = [
  "HEAD.lock",
  "packed-refs.lock",
  // The one of `main`, which would hold the next request.
  "refs/targets/0d6e4079e36703eb.lock",
  `refs/units/${w1}/${"3".repeat(40)}.lock`,
  "objects/pack/tmp_pack_AbCdEf",
  "objects/3f/tmp_obj_AbCdEf",
  "objects/tmp_objdir-incoming-AbCdEf/3f/half",
];

async function answerOf({ stdin, stdout }: ChildProcess, question: string): Promise<string> {
  stdin!.write(`${question}\n`);
  return String(await once(stdout!, "data"));
}

/** It works in the folder, and goes on until its input ends. */
async function startProgram(t: TestContext, cwd: string, file: string, args: readonly string[]) {
  const program = spawn(file, args, { cwd });
  t.onTestFinished(() => void program.kill("SIGKILL"));
  await answerOf(program, "HEAD");
  return program;
}

async function begin(t: TestContext) {
  const place = await engineeringFor(t);
  return {
    ...place,
    /** The repository that the Installation keeps. */
    kept: place.folderOf(777),
    /** Beside the folder of the module, and with the beginning of its name. */
    ofTheTeam: `${place.directory}-of-the-team`,
    /** Where `acme/shop` is, on GitHub. */
    shop: "",
    /** The commits, by the name they have here. */
    commits: {} as Record<string, string>,
    programs: {} as Record<"left" | "gitk" | "team", ChildProcess>,
    /** A `git` that goes on until its input ends. */
    startGit: (cwd: string) =>
      startProgram(t, cwd, "git", ["--git-dir=.", "cat-file", "--batch-check"]),
    /** A program with another name, which only repeats what it reads. */
    async startGitk(cwd: string) {
      const file = join(place.directory, "..", "gitk");
      await writeFile(file, "#!/bin/sh\nwhile read line; do echo $line; done\n", { mode: 0o755 });
      return await startProgram(t, cwd, file, []);
    },
    async bring() {
      const answer = await place.module().bringTarget(w1);
      assert(answer.kind === "kept");
      return answer.commit;
    },
  };
}

scenarios(import.meta.filename, begin, {
  "que o Trabalho W1 guarda o commit {code}, a ponta da `main` de {code}": async (
    world,
    commit,
    repository,
  ) => {
    const { path, a1 } = await world.publish(repository, 777);
    world.shop = path;
    await world.register(w1);
    world.module().start();
    world.commits[commit] = await world.bring();
    assert(world.commits[commit] === a1);
  },
  "que W1 guarda também o commit {code}, que só existe na Instalação": async (
    { kept, commits },
    commit,
  ) => {
    const made = await commitTo(kept, "refs/made", commit);
    await git(kept, ["update-ref", `refs/units/${w1}/${made}`, made]);
    await git(kept, ["update-ref", "-d", "refs/made"]);
    commits[commit] = made;
  },
  "que a queda deixou um `git` rodando no repositório guardado": async (world) => {
    world.programs.left = await world.startGit(world.kept);
  },
  "que ela deixou ali travas, objetos pela metade e uma referência provisória": async ({
    kept,
  }) => {
    for (const path of halves) {
      await mkdir(dirname(join(kept, path)), { recursive: true });
      await writeFile(join(kept, path), "half");
    }
    await commitTo(kept, "refs/incoming/0b1c2d3e", "x1");
  },
  "que ela deixou uma cópia pela metade entre os arquivos em trânsito": async ({ directory }) => {
    const copy = join(directory, "incoming", "copy-AbCdEf");
    await mkdir(copy);
    await git(copy, ["init", "--quiet", "--bare"]);
  },
  "que o time tem um `gitk` aberto no repositório guardado": async (world) => {
    world.programs.gitk = await world.startGitk(world.kept);
  },
  "que um `git` do time roda em outra pasta, com uma trava": async (world) => {
    const { ofTheTeam } = world;
    await mkdir(ofTheTeam);
    await git(ofTheTeam, ["init", "--quiet", "--bare"]);
    await commitTo(ofTheTeam, "refs/heads/main", "t1");
    world.programs.team = await world.startGit(ofTheTeam);
    await writeFile(join(ofTheTeam, "HEAD.lock"), "");
  },

  "o Controlador parte de novo": async ({ restart }) => (await restart()).start(),
  "a `main` avança para {code}, e W1 a pede": async (world, commit) => {
    const tip = await commitTo(world.shop, "refs/heads/main", commit);
    world.commits[commit] = await world.bring();
    assert(world.commits[commit] === tip);
  },

  "o `git` que sobrou terminou": async ({ programs: { left } }) => {
    if (left.signalCode === null) await once(left, "exit");
    expect(left.signalCode).toBe("SIGKILL");
  },
  "o repositório guardado não tem trava, objeto pela metade nem referência provisória": async ({
    kept,
  }) => {
    const left = ["**/*.lock", "**/tmp_*", "refs/incoming/*"];
    expect(await Array.fromAsync(glob(left, { cwd: kept }))).toEqual([]);
  },
  "não há arquivo em trânsito": async ({ directory }) => {
    expect(await readdir(join(directory, "incoming"))).toEqual([]);
  },
  "o `gitk` e o `git` do time continuam rodando, e a trava dele continua lá": async ({
    programs: { gitk, team },
    ofTheTeam,
  }) => {
    expect(await answerOf(gitk, "still here")).toBe("still here\n");
    expect(await answerOf(team, "refs/heads/main")).toContain(" commit ");
    expect(await readdir(ofTheTeam)).toContain("HEAD.lock");
  },
  "W1 guarda, inteiros, os commits:": async ({ kept, commits, expectSound }, rows) => {
    const expected = rows.map(([name]) => commits[name!]!);
    const ofW1 = (await refsOf(kept)).filter((ref) => ref.startsWith("refs/units/"));
    expect(ofW1.toSorted()).toEqual(
      expected.map((commit) => `refs/units/${w1}/${commit} ${commit}`).toSorted(),
    );
    await expectSound();
  },
});
