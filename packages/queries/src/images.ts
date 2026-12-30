import type { ImageList, PreparationView } from "@factory/resources/api/image-list";
import type { ResourceFailures } from "@factory/resources/api/resource-failures";
import type { ContractItem, Refusal } from "@factory/resources/api/types";
import type { Block } from "./api/types.ts";
import { damaged, note, table } from "./blocks.ts";
import type { Common, Part } from "./screen.ts";

const states: Record<PreparationView["state"], string> = {
  "under-way": "em preparação",
  ready: "pronta",
  refused: "recusada",
  absent: "ausente",
};
const steps: Record<NonNullable<PreparationView["step"]>, string> = {
  construct: ", construindo",
  verify: ", verificando",
};
const situationOf = ({ state, step, outOfReach }: PreparationView) =>
  `${states[state]}${step ? steps[step] : ""}${outOfReach ? ", e a conta de agora não a alcança" : ""}`;

const itemStates: Record<Exclude<ContractItem["state"], "met">, string> = {
  missing: "falta",
  outdated: "versão antiga",
  failed: "falhou",
};

function whyRefused(heading: string, refusal: Refusal): readonly Block[] {
  switch (refusal.type) {
    case "construction-failed": {
      const { output, minutes } = refusal;
      const text = output || "A construção não escreveu nada.";
      return [
        { kind: "text", heading, text },
        ...(minutes === null ? [] : [note(`A construção não terminou em ${minutes} minutos.`)]),
      ];
    }
    case "contract-unmet":
      return [
        table(
          heading,
          ["Item", "Situação", "Encontrado", "Exigido"],
          refusal.items.flatMap(({ id, state, found, required }) =>
            state === "met" ? [] : [[id, itemStates[state], found, required]],
          ),
        ),
        ...refusal.items.flatMap(({ id, detail }): readonly Block[] =>
          detail === null ? [] : [{ kind: "text", heading: `Item ${id}`, text: detail }],
        ),
      ];
  }
}

/** What was saved with a name that nobody uses any more. */
function leftoversIn(preparations: readonly PreparationView[]): readonly Block[] {
  const rows = preparations.flatMap(({ image, preparation, leftovers }) =>
    leftovers.map((name) => [image, String(preparation), name]),
  );
  if (rows.length === 0) return [];
  return [
    table("Podem ser apagadas na Lizard", ["Imagem", "Preparação", "Nome no provedor"], rows),
    note("A Factory não confere se já foram apagadas."),
  ];
}

export function images(
  [listed, failures]: readonly [
    Awaited<ReturnType<ImageList["list"]>> | null,
    Awaited<ReturnType<ResourceFailures["list"]>> | null,
  ],
  { show }: Common,
): readonly Part[] {
  const preparations = listed?.preparations ?? [];
  // The list leaves them out.
  const unreadable = (failures?.unreadable ?? []).filter(({ what }) => what === "a Imagem");
  const missing: readonly Part[] = listed && failures ? [] : ["Recursos"];
  const isWhole = missing.length + unreadable.length === 0;
  return [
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
      preparations.map((view) => [
        view.image,
        String(view.preparation),
        view.provider,
        view.object,
        situationOf(view),
        view.lastUsedAt === null ? null : show(view.lastUsedAt),
        view.inUse ? "sim" : "não",
      ]),
      { empty: isWhole ? "Nenhuma Imagem." : null },
    ),
    ...unreadable.map(({ id }) => damaged(`O registro da Imagem ${id} está estragado. `)),
    ...missing,
    ...preparations.flatMap(({ image, preparation, refusal }) =>
      refusal ? whyRefused(`Imagem ${image}, Preparação ${preparation}`, refusal) : [],
    ),
    ...leftoversIn(preparations),
  ];
}
