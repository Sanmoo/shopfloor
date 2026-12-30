import type { ConfigurationView, Declared } from "@factory/administration/api/configuration-view";
import { facts, note, table, tableOfChanges } from "./blocks.ts";
import type { Common, Part } from "./screen.ts";

type Answer<Read extends keyof ConfigurationView> = Awaited<
  ReturnType<ConfigurationView[Read]>
> | null;

const situations: Record<Declared["state"], string> = {
  applied: "em dia",
  "not-applied": "tem mudanças não aplicadas",
  unreadable: "não pode ser lido",
};

export function configuration(
  answer: Answer<"view">,
  { installation, show }: Common,
): readonly Part[] {
  if (!answer) return ["Administração"];
  const { revision, items, declared } = answer;
  // The line that tells what is wrong with the file. Closed records refuse it.
  const next =
    declared.state === "applied" || installation?.closedAt ? [] : ["factory config check"];
  const situation = situations[declared.state];
  return [
    ...(revision
      ? [
          facts("Configuração vigente", [
            ["Revisão", String(revision.number)],
            ["Aplicada em", show(revision.at)],
            ["Por", revision.author],
          ]),
          table(
            "Itens",
            ["Item", "Valor"],
            items.map(({ path, value, isDefault }) => [
              path,
              isDefault ? `${value} (padrão)` : value,
            ]),
          ),
        ]
      : [note("Não há Configuração vigente.")]),
    facts(
      "Arquivo",
      declared.state === "unreadable"
        ? [
            ["Situação", situation],
            ["Motivo", declared.reason, next],
          ]
        : [["Situação", situation, next]],
    ),
    ...(declared.state === "not-applied" ? [tableOfChanges(declared.changes)] : []),
  ];
}

export function configurationHistory(
  answer: Answer<"revisions">,
  { show }: Common,
): readonly Part[] {
  if (!answer) return ["Administração"];
  if (answer.revisions.length === 0) return [note("Nenhuma Configuração foi aplicada.")];
  return answer.revisions.flatMap(({ number, at, author, changes }) => [
    facts(`Revisão ${number}`, [
      ["Aplicada em", show(at)],
      ["Por", author],
    ]),
    tableOfChanges(changes),
  ]);
}
