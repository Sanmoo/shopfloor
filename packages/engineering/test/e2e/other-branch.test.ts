import { scenarios } from "@factory/shared/scenarios";
import { expect } from "vitest";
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

const toMain = "git checkout --quiet -b main origin/main";

scenarios(import.meta.filename, interrupted, {
  "que um agente trabalha no Trabalho W1, a partir da `main` de {code}": works,
  "que ele fez os commits {code} e {code} na branch que recebeu": async (world, one, other) =>
    await makes(one, other)(world),
  "que ele foi para a `main`, e fez ali o commit {code}": async (world, name) => {
    await world.inside(toMain);
    await makes(name)(world);
  },
  "que ele foi para a `main`, e alterou {code}": async ({ inside }, path) => {
    await inside(`${toMain}; echo mine > ${path}`);
  },
  "a atividade é interrompida": stops,
  "a Sandbox acaba, e a atividade continua em outra": goesOn,
  "o trabalho guardado de W1 está em {code}": (world, name) => {
    expect(world.preserved).toEqual({ kind: "preserved" });
    expect(lastOf(world)).toBe(world.commits[name]);
  },
  "o código está em {code}, e {code} está fora da branch, como material avulso": async (
    { inside, commits, expectSound },
    name,
    other,
  ) => {
    const look =
      "git rev-parse HEAD; git for-each-ref --format='%(refname) %(objectname)' refs/factory";
    const loose = commits[other];
    expect(await inside(look, "S2")).toBe(`${commits[name]}\nrefs/factory/loose/${loose} ${loose}`);
    await expectSound();
  },
  "o código está em {code}, e o que ele mudou está fora da branch, em um commit da Factory": async (
    world,
    name,
  ) => {
    const { inside, commits, expectSound, changeOf } = world;
    const [loose] = changeOf().loose;
    expect(
      await inside(`git rev-parse HEAD; git show refs/factory/loose/${loose}:README.md`, "S2"),
    ).toBe(`${commits[name]}\nmine`);
    await isByFactory(world, loose!);
    await expectSound();
  },
  "o agente lê, em inglês:": reads,
});
