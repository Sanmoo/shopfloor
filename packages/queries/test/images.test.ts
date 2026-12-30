import type { PreparationView } from "@factory/resources/api/image-list";
import type { ContractItem } from "@factory/resources/api/types";
import { expect, test } from "vitest";
import type { Block } from "../src/api/types.ts";
import { damaged, installation, note, table } from "./queries.ts";

const list = (rows: readonly string[][], empty: string | null = "Nenhuma Imagem.") =>
  table(
    null,
    [
      "Imagem",
      "Preparação",
      "Provedor",
      "Nome no provedor",
      "Situação",
      "Última vez usada",
      "Em uso",
    ],
    rows,
    { empty },
  );
const ready: PreparationView = {
  image: "I1",
  preparation: 1,
  provider: "main",
  object: "factory-i1-1",
  leftovers: [],
  state: "ready",
  step: null,
  refusal: null,
  outOfReach: false,
  lastUsedAt: null,
  inUse: false,
};

test("there is none", async () => {
  const { views } = installation();
  expect(await views().images()).toEqual({
    kind: "read",
    view: { complete: true, blocks: [list([])] },
  });
});

test("one in each situation, and what the team may erase in the provider", async () => {
  const { imageList, views } = installation();
  const underWay = { ...ready, object: null, state: "under-way", inUse: true } as const;
  imageList.kept = [
    { ...ready, state: "absent" },
    { ...ready, preparation: 2, lastUsedAt: "2026-12-26T10:00:00.000Z", inUse: true },
    { ...ready, image: "I2", outOfReach: true },
    { ...underWay, image: "I3", step: "construct", leftovers: ["factory-i3-a", "factory-i3-b"] },
    { ...underWay, image: "I4", step: "verify", outOfReach: true },
  ];
  const { view } = await views().images();
  const outOfReach = ", e a conta de agora não a alcança";
  expect(view).toEqual({
    complete: true,
    blocks: [
      list([
        ["I1", "1", "main", "factory-i1-1", "ausente", "—", "não"],
        ["I1", "2", "main", "factory-i1-1", "pronta", "2026-12-26 07:00 -03:00", "sim"],
        ["I2", "1", "main", "factory-i1-1", `pronta${outOfReach}`, "—", "não"],
        ["I3", "1", "main", "—", "em preparação, construindo", "—", "sim"],
        ["I4", "1", "main", "—", `em preparação, verificando${outOfReach}`, "—", "sim"],
      ]),
      table(
        "Podem ser apagadas na Lizard",
        ["Imagem", "Preparação", "Nome no provedor"],
        [
          ["I3", "1", "factory-i3-a"],
          ["I3", "1", "factory-i3-b"],
        ],
      ),
      note("A Factory não confere se já foram apagadas."),
    ],
  });
});

const item = (id: string, state: ContractItem["state"], found: string | null): ContractItem => ({
  id,
  state,
  found,
  required: `o ${id} certo`,
  detail: null,
});
const heading = "Imagem I1, Preparação 3";
const output = (text: string): Block => ({ kind: "text", heading, text });
test.for<{ name: string; refusal: PreparationView["refusal"]; said: readonly Block[] }>([
  {
    name: "the construction failed",
    refusal: { type: "construction-failed", output: "broken", minutes: null },
    said: [output("broken")],
  },
  {
    name: "the construction did not finish, and printed nothing",
    refusal: { type: "construction-failed", output: "", minutes: 30 },
    said: [
      output("A construção não escreveu nada."),
      note("A construção não terminou em 30 minutos."),
    ],
  },
  {
    name: "it does not have what the Factory needs",
    refusal: {
      type: "contract-unmet",
      items: [
        item("tmp", "met", null),
        item("bash", "missing", null),
        item("git", "outdated", "2.39"),
        { ...item("docker", "failed", null), detail: "permission denied" },
        { ...item("shell", "failed", "sem `sort`"), detail: "sort: broken" },
      ],
    },
    said: [
      table(
        heading,
        ["Item", "Situação", "Encontrado", "Exigido"],
        [
          ["bash", "falta", "—", "o bash certo"],
          ["git", "versão antiga", "2.39", "o git certo"],
          ["docker", "falhou", "—", "o docker certo"],
          ["shell", "falhou", "sem `sort`", "o shell certo"],
        ],
      ),
      { kind: "text", heading: "Item docker", text: "permission denied" },
      { kind: "text", heading: "Item shell", text: "sort: broken" },
    ],
  },
])("one that was refused: $name", async ({ refusal, said }) => {
  const { imageList, views } = installation();
  imageList.kept = [{ ...ready, preparation: 3, object: null, state: "refused", refusal }];
  const { view } = await views().images();
  const refused = list([["I1", "3", "main", "—", "recusada", "—", "não"]]);
  expect(view).toEqual({ complete: true, blocks: [refused, ...said] });
});

test("one with a damaged record is told, and there is never none", async () => {
  const { resourceFailures, views } = installation();
  resourceFailures.kept = {
    failures: [],
    unreadable: [
      { what: "a Sandbox", id: "S1" },
      { what: "a Imagem", id: "I9" },
    ],
  };
  const { view } = await views().images();
  const said =
    "O registro da Imagem I9 está estragado. Siga «Registro estragado», no guia de instalação.";
  expect(view).toEqual({ complete: false, blocks: [damaged(said)] });
});
