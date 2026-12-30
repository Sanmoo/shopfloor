import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext } from "vitest";
import type { DefinitionVersion } from "../../src/api/types.ts";
import { judgeLiveUses } from "../application/installation.ts";
import { changed, example, type ExampleFiles } from "../domain/example.ts";
import { definitionOverGit } from "./definition.ts";

const at = (time: string) => `2026-12-26T${time}.000Z`;

const { "agents/builder.yaml": builder, ...others } = example;
/** By what the scenario says of each one. */
const contents: Record<string, ExampleFiles> = {
  "a Definição de exemplo": example,
  "a de c1, com o agente `builder` renomeado para `implementer`": changed(
    "processes/standard.yaml",
    "agent: builder",
    "agent: implementer",
    { ...others, "agents/implementer.yaml": builder! },
  ),
  "a de c1, com outro texto na skill `tdd`": changed(
    "skills/tdd/SKILL.md",
    "Escreva",
    "Sempre escreva",
  ),
};

async function begin(t: TestContext) {
  const versions = new Map<string, DefinitionVersion>();
  return {
    ...(await definitionOverGit(t)),
    versions,
    version: (name: string) => versions.get(name)!,
    commitOf: (name: string) => versions.get(name)!.slice(-40),
    answer: undefined as unknown,
  };
}

scenarios(import.meta.filename, begin, {
  "que o repositório da Definição tem estes commits:": async (
    { commit, versions },
    [, ...rows],
  ) => {
    for (const [name, content] of rows) versions.set(name!, await commit(contents[content!]!));
  },
  "às {time} o time confere {word}": async (world, time, name) => {
    world.clock.set(at(time));
    const { definitionApplication } = world.module();
    world.answer = await definitionApplication.check({ commit: world.commitOf(name) });
  },
  "às {time} o time aplica {word}": async (world, time, name) => {
    world.clock.set(at(time));
    world.answer = await world.apply(world.version(name));
  },
  "o Trabalho {word} começa com {word} e usa o agente {code}": (world, unit, name, agent) => {
    world.neighbors.liveBindings.steering.bind(unit, world.version(name));
    judgeLiveUses(world, { [unit]: agent });
  },

  "{word} pode ser aplicado, e nenhuma Definição está aplicada ainda": (
    { answer, commitOf },
    name,
  ) => {
    expect(answer).toMatchObject({ kind: "valid", commit: commitOf(name), base: null });
  },
  "{word} é a primeira Definição aplicada": ({ answer, version }, name) => {
    expect(answer).toMatchObject({ kind: "applied", version: version(name), base: null });
  },
  "{word} é recusado, porque tira um agente que o Trabalho {word} ainda usa": (
    { answer, version },
    name,
    unit,
  ) => {
    expect(answer).toMatchObject({
      kind: "refused",
      version: version(name),
      diagnostics: [{ code: "agent-in-use", affected: [unit] }],
    });
  },
  "{word} é aplicado no lugar de {word}, e só muda {code}": (
    { answer, version },
    name,
    base,
    path,
  ) => {
    expect(answer).toMatchObject({
      kind: "applied",
      version: version(name),
      base: version(base),
      changes: [{ path, change: "changed" }],
    });
  },
  "a situação da Definição mostra {word}, aplicado às {time} por {word}, com a cópia íntegra":
    async ({ module, version, commitOf }, name, time, author) => {
      const { source: _, ...status } = await module().definitionStatus.status();
      expect(status).toEqual({
        kind: "read",
        applied: {
          version: version(name),
          commit: commitOf(name),
          appliedAt: at(time),
          author,
          intact: true,
        },
      });
    },
  "mostra que a última leitura da fonte foi a de {word}, às {time}, sem problema": async (
    { module, repository, commitOf },
    name,
    time,
  ) => {
    expect((await module().definitionStatus.status()).source).toEqual({
      source: repository,
      triedAt: at(time),
      commit: commitOf(name),
      problem: null,
      lastReadAt: at(time),
    });
  },
  "o histórico mostra as duas aplicações, sem a recusa:": async (
    { module, version },
    [, ...rows],
  ) => {
    expect(await module().definitionStatus.history({ limit: 20 })).toEqual({
      kind: "read",
      entries: rows.map(([number, name, previous, revision, author, time]) => ({
        number: Number(number),
        version: version(name!),
        previous: previous === "nenhuma" ? null : version(previous!),
        configurationRevision: Number(revision),
        author,
        recordedAt: at(time!),
      })),
    });
  },
});
