import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext } from "vitest";
import { git } from "../git.ts";
import { goesOn, interrupted, isByFactory, lastOf, stops, works } from "./interrupted.ts";

/** How the agent sets each one, in the repository or for every one of its user. `$ran`: the command that leaves a trace. */
const programs: Readonly<Record<string, string>> = {
  "um hook": `printf '#!/bin/sh\\n%s\\n' "$ran" > .git/hooks/post-index-change
    chmod +x .git/hooks/post-index-change
    cp .git/hooks/post-index-change .git/hooks/reference-transaction`,
  "um filtro de conteúdo":
    'git config --global filter.x.clean "$ran; cat"; git config --global filter.x.smudge "$ran; cat"',
  "um driver de merge": 'git config --global merge.x.driver "$ran; true"',
  "um conversor de texto para o diff": 'git config diff.x.textconv "$ran; cat"',
  "um programa de diff": 'git config diff.external "$ran; true"',
  "um monitor de arquivos": 'git config core.fsmonitor "$ran; false"',
};

async function begin(t: TestContext) {
  const place = await interrupted(t);
  const traces = join(place.directory, "..", "traces");
  await mkdir(traces);
  return { ...place, traces, configured: [] as string[] };
}

scenarios(import.meta.filename, begin, {
  "que um agente trabalha no Trabalho W1, a partir da `main` de {code}": works,
  "que ele configurou o `git` da Sandbox para rodar:": async (
    { inside, traces, configured },
    rows,
  ) => {
    await inside(
      "mkdir -p .git/hooks ../home; echo '*.md filter=x diff=x merge=x' > .gitattributes",
    );
    for (const [name] of rows) {
      const ran = `touch '${join(traces, name!)}'`;
      await inside(`ran="${ran}"; ${programs[name!]}`);
      configured.push(name!);
    }
    expect(configured.toSorted()).toEqual(Object.keys(programs).toSorted());
  },
  "que cada um deles roda quando o agente usa o `git`": async ({ inside, traces, configured }) => {
    await inside(`git add .gitattributes; git commit --quiet -m attributes
      git checkout --quiet -b other; echo one > README.md; git commit --quiet -am one
      git checkout --quiet -; echo two > README.md; git diff > ../out; git diff --no-ext-diff > ../out
      git commit --quiet -am two; git merge --quiet other > ../out 2>&1; git branch --quiet -D other
      test "$(git status --porcelain)" = ''`);
    expect((await readdir(traces)).toSorted()).toEqual(configured.toSorted());
    for (const name of configured) await rm(join(traces, name));
  },
  "que ele alterou {code} e mandou o `git` ignorar a alteração": async (
    { inside, traces },
    path,
  ) => {
    await inside(`echo hidden > ${path}; git update-index --assume-unchanged ${path}`);
    for (const name of await readdir(traces)) await rm(join(traces, name));
  },
  "que ele criou {code} e o pôs na lista de exclusão do repositório": async (
    { inside, traces },
    path,
  ) => {
    await inside(`echo hidden > ${path}; mkdir -p .git/info; echo ${path} > .git/info/exclude`);
    expect(await inside("git status --porcelain")).toBe("");
    for (const name of await readdir(traces)) await rm(join(traces, name));
  },
  "a atividade é interrompida": stops,
  "a Sandbox acaba, e a atividade continua em outra": goesOn,
  "nenhum daqueles programas rodou": async ({ traces, preserved }) => {
    expect(preserved).toEqual({ kind: "preserved" });
    expect(await readdir(traces)).toEqual([]);
  },
  "o último commit guardado é da Factory, e traz as duas alterações": async (world) => {
    const commit = lastOf(world);
    await isByFactory(world, commit);
    for (const path of ["README.md", "notes.txt"])
      expect(await git(world.folderOf(777), ["show", `${commit}:${path}`])).toBe("hidden");
    await world.expectSound();
  },
});
