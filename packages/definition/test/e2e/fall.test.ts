import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext } from "vitest";
import { changed, example } from "../domain/example.ts";
import { definitionOverGit } from "./definition.ts";

async function begin(t: TestContext) {
  const place = await definitionOverGit(t);
  const c1 = await place.commit(example);
  const c2 = await place.commit(changed("prompts/build.md", "Implemente", "Faça"));
  const { directory } = place;
  const database = place.memory.open();
  t.onTestFinished(() => database.close());
  return {
    ...place,
    database,
    versions: { c1, c2 } as Record<string, typeof c1>,
    request: { command: { id: "1-aa", author: "ops" }, commit: c2.slice(-40) },
    /** The files of the versions, by their content. */
    files: async () => (await readdir(join(directory, "contents"))).toSorted(),
    filesOfC1: [] as string[],
    answer: undefined as unknown,
  };
}

scenarios(import.meta.filename, begin, {
  "que o commit c1 da Definição está aplicado": async (world) => {
    await world.apply(world.versions["c1"]!);
    world.filesOfC1 = await world.files();
  },
  "o time aplica c2, que só muda um prompt, e a Factory cai antes de terminar de guardá-lo":
    async ({ database, module, request }) => {
      database.transaction((db) =>
        db.run(`CREATE TRIGGER fall BEFORE INSERT ON version_files
                  BEGIN SELECT RAISE(ABORT, 'the process fell'); END`),
      );
      const applying = module().definitionApplication.apply(request);
      await expect(applying).rejects.toThrow("the process fell");
      database.transaction((db) => db.run("DROP TRIGGER fall"));
    },
  "a queda deixa no disco uma cópia incompleta do repositório": async ({ directory }) => {
    // The adapter removes its folder also when who reads it fails: only a real fall leaves one.
    await mkdir(join(directory, "incoming", "commit-1", "objects"), { recursive: true });
  },
  "o Controlador parte de novo": async ({ restart }) => {
    await restart();
  },
  "o time repete o mesmo comando": async (world) => {
    world.answer = await world.module().definitionApplication.apply(world.request);
  },

  "no disco há um arquivo a mais que os de c1": async ({ files, filesOfC1 }) => {
    expect(await files()).toHaveLength(filesOfC1.length + 1);
  },
  "no disco só há os arquivos de c1": async ({ directory, files, filesOfC1 }) => {
    expect(await files()).toEqual(filesOfC1);
    expect(await readdir(directory)).toEqual(["contents"]);
  },
  "a Definição aplicada é a de {word}": async ({ module, versions }, name) => {
    const applied = await module().definitionContent.applied();
    expect(applied).toEqual({ kind: "applied", version: versions[name] });
  },
  "{word} é aplicado no lugar de {word}": ({ answer, versions }, name, base) => {
    expect(answer).toMatchObject({
      kind: "applied",
      version: versions[name],
      base: versions[base],
    });
  },
});
