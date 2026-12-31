import { scenarios } from "@factory/shared/scenarios";
import { assert, expect, type TestContext } from "vitest";
import { git } from "../git.ts";
import { w1 } from "./engineering.ts";
import {
  goesOn,
  interrupted,
  isByFactory,
  lastOf,
  makes,
  reads,
  stops,
  works,
} from "./interrupted.ts";

async function begin(t: TestContext) {
  const place = await interrupted(t);
  let delivery = 0;
  return {
    ...place,
    answer: { kind: "nothing" } as object,
    deliver: () => place.inspect((delivery += 1), { attempt: 2, sandbox: "S2" }),
  };
}

scenarios(import.meta.filename, begin, {
  "que um agente trabalha no Trabalho W1, a partir da `main` de {code}": works,
  "que ele fez o commit {code}": async (world, name) => await makes(name)(world),
  "que ele alterou {code}": async ({ inside }, path) => {
    await inside(`printf 'two\\r\\n' > ${path}`);
  },
  "que ele apagou {code}": async ({ inside }, path) => {
    await inside(`rm ${path}`);
  },
  "que ele criou a imagem {code}": async ({ inside }, path) => {
    await inside(`printf '\\211PNG\\r\\n\\032\\n\\000\\377' > ${path}`);
  },
  "que ele criou {code}, que nenhum `.gitignore` cobre": async ({ inside }, path) => {
    await inside(`echo KEY=1 > ${path}`);
  },
  "que ele criou o executável {code}": async ({ inside }, path) => {
    await inside(`echo ls > ${path}; chmod +x ${path}`);
  },
  "que ele criou o link {code}, para {code}": async ({ inside }, path, to) => {
    await inside(`ln -s ${to} ${path}`);
  },
  "que ele criou a pasta {code}, que é outro repositório Git": async ({ inside }, path) => {
    await inside(`git init --quiet ${path}; echo x > ${path}/work.txt`);
  },

  "a atividade é interrompida": stops,
  "a Sandbox acaba, e a atividade continua em outra": goesOn,
  "ele entrega sem mudar nada": async (world) => {
    world.answer = await world.deliver();
  },
  "ele refaz o conteúdo em um commit dele, e entrega": async (world) => {
    world.commits["c2"] = await world.inside(
      "git reset --quiet --soft HEAD~1; git commit --quiet -m mine; git rev-parse HEAD",
      "S2",
    );
    world.answer = await world.deliver();
  },

  "a Factory guarda o trabalho, e só depois libera a Sandbox": async (world) => {
    expect(world.preserved).toEqual({ kind: "preserved" });
    expect(await world.keptIn(lastOf(world))).toBe(true);
    expect([...world.sandboxPreservation.released]).toEqual(["S1"]);
  },
  "o último commit guardado é da Factory, sobre {code}, e diz:": async (world, name, rows) => {
    const commit = lastOf(world);
    world.commits["e1"] = commit;
    await isByFactory(world, commit);
    const text = await git(world.folderOf(777), ["show", "--no-patch", "--format=%P%n%B", commit]);
    expect(text).toBe([world.commits[name], ...rows.map(([line]) => line)].join("\n"));
  },
  "o último commit guardado é {code}": (world, name) => {
    expect(lastOf(world)).toBe(world.commits[name]);
  },
  "a pasta é a mesma, menos {code}, e o `git status` diz que não falta nada": async (
    { left, filesIn, inside },
    path,
  ) => {
    expect(left).not.toBe("");
    expect(await filesIn("S2")).toBe(left);
    expect(left).not.toContain(`./${path}/`);
    expect(await inside("git status --porcelain", "S2")).toBe("");
  },
  "o agente lê, em inglês:": reads,
  "a Factory devolve a entrega, e diz ao agente, em inglês:": ({ answer, commits }, rows) => {
    const texts = rows.map(([text]) =>
      text!.replace("commit e1", `commit ${commits["e1"]!.slice(0, 7)}`),
    );
    expect(answer).toMatchObject({ kind: "correctable", reasons: texts.map((text) => ({ text })) });
  },
  "a Factory aceita a entrega, e o commit dele é a versão vigente de W1": async (world) => {
    expect(world.answer).toMatchObject({ kind: "acceptable", version: world.commits["c2"] });
    expect(world.versionsOf(w1)).toEqual([world.commits["c2"]]);
    assert(world.commits["c2"] !== world.commits["e1"]);
    await world.expectSound();
  },
});
