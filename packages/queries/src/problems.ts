import type { AdministrationFailures } from "@factory/administration/api/administration-failures";
import type { ExecutionFailures } from "@factory/execution/api/execution-failures";
import type { ResourceAttention } from "@factory/resources/api/resource-attention";
import type { ResourceFailures } from "@factory/resources/api/resource-failures";
import type { SteeringFailures } from "@factory/steering/api/steering-failures";
import { damaged, note, table } from "./blocks.ts";
import type { Common, Part } from "./screen.ts";
import { effectTypes, steps } from "./tickets.ts";

/** What stopped, of each reading. null: it did not answer. */
export type Found = readonly [
  attention: Awaited<ReturnType<ResourceAttention["list"]>> | null,
  resources: Awaited<ReturnType<ResourceFailures["list"]>> | null,
  administration: Awaited<ReturnType<AdministrationFailures["list"]>> | null,
  execution: Awaited<ReturnType<ExecutionFailures["list"]>> | null,
  steering: Awaited<ReturnType<SteeringFailures["list"]>> | null,
];

const defectsIn = ([, resources, administration, execution, steering]: Found) =>
  [
    { context: "Administração", failures: administration?.failures ?? [] },
    { context: "Recursos", failures: resources?.failures ?? [] },
    { context: "Execução", failures: execution?.failures ?? [] },
    { context: "Condução", failures: steering?.failures ?? [] },
  ].flatMap(({ context, failures }) => failures.map((failure) => ({ context, ...failure })));

/** The records that nobody can read. */
const damagedIn = ([, resources, , execution, steering]: Found) => [
  ...(resources?.unreadable ?? []),
  ...(execution?.unreadable ?? []).map(({ run }) => ({ what: "a Execução do processo", id: run })),
  ...(steering?.unreadable ?? []),
];

/** What does not go on, in a ticket or in one of its Works. */
const stoppedIn = ([, , , , steering]: Found) => [
  ...(steering?.steps ?? []).map(({ step, ...rest }) => ({ what: steps[step], ...rest })),
  ...(steering?.effects ?? []).map(({ type, ...rest }) => ({ what: effectTypes[type], ...rest })),
];

/** How many wait for a person. The Factory still repeats a defect that is not exhausted. */
export const howMany = (found: Found): number =>
  (found[0]?.issues.length ?? 0) +
  (found[3]?.unconfirmed.length ?? 0) +
  damagedIn(found).length +
  // A step that a defect holds is in the defects too.
  stoppedIn(found).filter(({ fact }) => fact?.code !== "internal-failure").length +
  defectsIn(found).filter(({ exhausted }) => exhausted).length;

/** Where there may be more. */
export const notAnswered = ([
  attention,
  resources,
  administration,
  execution,
  steering,
]: Found): readonly Part[] => [
  ...(administration ? [] : ["Administração" as const]),
  ...(attention && resources ? [] : ["Recursos" as const]),
  ...(execution ? [] : ["Execução" as const]),
  ...(steering ? [] : ["Condução" as const]),
];

export function problems(found: Found, { show }: Common): readonly Part[] {
  const [attention, , , execution] = found;
  const issues = attention?.issues ?? [];
  const unconfirmed = execution?.unconfirmed ?? [];
  const stopped = stoppedIn(found);
  const unreadable = damagedIn(found);
  const defects = defectsIn(found);
  const missing = notAnswered(found);
  const isEmpty = [issues, unconfirmed, stopped, unreadable, defects, missing].every(
    ({ length }) => length === 0,
  );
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
      "Agentes sem fim confirmado",
      ["Invocação", "De quem", "O que fazer", "Desde"],
      unconfirmed.map(({ invocation, unit, text, since }) => [invocation, unit, text, show(since)]),
    ),
    table(
      "Tickets e Trabalhos",
      ["O quê", "O que parou", "Desde", "Motivo"],
      stopped.map(({ ticket, what, since, fact }) => [
        ticket.reference,
        what,
        show(since),
        fact && fact.text,
      ]),
      { next: stopped.map(({ ticket }) => `factory ticket '${ticket.reference}' check`) },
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
