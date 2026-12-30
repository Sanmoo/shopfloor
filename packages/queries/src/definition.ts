import type { DefinitionStatus } from "@factory/definition/api/definition-status";
import { facts, lineToCopy, note, table } from "./blocks.ts";
import type { Common, Part } from "./screen.ts";

type Answer<Read extends keyof DefinitionStatus> = Awaited<
  ReturnType<DefinitionStatus[Read]>
> | null;

export function definition(
  answer: Answer<"status">,
  { installation, show }: Common,
): readonly Part[] {
  if (!answer) return ["Definição"];
  const { applied, source } = answer;
  // Closed records refuse it.
  const lines = (line: string) => (installation?.closedAt ? [] : [line]);
  return [
    ...(applied
      ? [
          facts("Aplicada", [
            ["Versão", applied.version],
            ["Aplicada em", show(applied.appliedAt)],
            ["Por", applied.author],
            applied.intact
              ? ["Cópia íntegra", "sim"]
              : ["Cópia íntegra", "não", lines(`factory definition check ${applied.commit}`)],
          ]),
        ]
      : [note("Não há Definição aplicada."), ...lines("factory definition check").map(lineToCopy)]),
    ...(source
      ? [
          facts("Fonte", [
            ["Fonte", source.source],
            ["Última tentativa", show(source.triedAt)],
            ["Última leitura", source.lastReadAt === null ? "ainda não" : show(source.lastReadAt)],
            ["Commit", source.commit ?? "nenhum"],
            [
              "Problema",
              source.problem ?? "nenhum",
              source.problem ? lines("factory definition check") : [],
            ],
          ]),
        ]
      : []),
  ];
}

/** `answer`: with one more than `limit`, if there is. */
export function definitionHistory(
  answer: Answer<"history">,
  { show }: Common,
  limit: number,
): readonly Part[] {
  if (!answer) return ["Definição"];
  const { entries } = answer;
  const newest = limit === 1 ? "Só o mais recente." : `Só os ${limit} mais recentes.`;
  return [
    table(
      null,
      ["Número", "Versão", "Anterior", "Revisão da Configuração", "Quem", "Quando"],
      entries
        .slice(0, limit)
        .map(({ number, version, previous, configurationRevision, author, recordedAt }) => [
          String(number),
          version,
          previous,
          String(configurationRevision),
          author,
          show(recordedAt),
        ]),
      { empty: "Nenhuma Definição foi aplicada." },
    ),
    ...(entries.length > limit ? [note(`${newest} Para ver mais: \`--limit\`.`)] : []),
  ];
}
