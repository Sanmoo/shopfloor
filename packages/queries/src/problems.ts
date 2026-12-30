import type { AdministrationFailures } from "@factory/administration/api/administration-failures";
import type { ResourceAttention } from "@factory/resources/api/resource-attention";
import type { ResourceFailures } from "@factory/resources/api/resource-failures";
import { damaged, note, table } from "./blocks.ts";
import type { Common, Part } from "./screen.ts";

/** What stopped, of each reading. null: it did not answer. */
export type Found = readonly [
  attention: Awaited<ReturnType<ResourceAttention["list"]>> | null,
  resources: Awaited<ReturnType<ResourceFailures["list"]>> | null,
  administration: Awaited<ReturnType<AdministrationFailures["list"]>> | null,
];

const defectsIn = ([, resources, administration]: Found) =>
  [
    { context: "Administração", failures: administration?.failures ?? [] },
    { context: "Recursos", failures: resources?.failures ?? [] },
  ].flatMap(({ context, failures }) => failures.map((failure) => ({ context, ...failure })));

/** How many wait for a person. The Factory still repeats a defect that is not exhausted. */
export const howMany = (found: Found): number =>
  (found[0]?.issues.length ?? 0) +
  (found[1]?.unreadable.length ?? 0) +
  defectsIn(found).filter(({ exhausted }) => exhausted).length;

/** Where there may be more. */
export const notAnswered = ([attention, resources, administration]: Found): readonly Part[] => [
  ...(administration ? [] : ["Administração" as const]),
  ...(attention && resources ? [] : ["Recursos" as const]),
];

export function problems(found: Found, { show }: Common): readonly Part[] {
  const [attention, resources] = found;
  const issues = attention?.issues ?? [];
  const unreadable = resources?.unreadable ?? [];
  const defects = defectsIn(found);
  const missing = notAnswered(found);
  const isEmpty = [issues, unreadable, defects, missing].every(({ length }) => length === 0);
  return [
    table(
      "Recursos",
      ["O que houve", "De quem", "Desde", "O que fazer"],
      issues.map(({ message, owner, since, action }) => [
        message,
        owner?.unit ?? null,
        show(since),
        action,
      ]),
      { next: issues.map(({ target }) => target && `factory resource ${target.id} verify`) },
    ),
    table(
      "Registros estragados",
      ["O quê", "Identidade"],
      unreadable.map(({ what, id }) => [what, id]),
    ),
    ...(unreadable.length === 0 ? [] : [damaged()]),
    table(
      "Defeitos da Factory",
      ["Contexto", "O quê", "Operação", "Vezes", "Próxima tentativa", "Mensagem"],
      defects.map(({ context, object, operation, times, nextAt, message }) => [
        context,
        object,
        operation,
        String(times),
        show(nextAt),
        message,
      ]),
    ),
    ...(defects.some(({ exhausted }) => exhausted)
      ? [note("Consulte o registro do Controlador. Depois da correção, a Factory tenta sozinha.")]
      : []),
    ...missing,
    ...(isEmpty ? [note("Nada parou.")] : []),
  ];
}
