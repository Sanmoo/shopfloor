import type { AdministrationFailures } from "@factory/administration/api/administration-failures";
import type { EngineeringFailures } from "@factory/engineering/api/engineering-failures";
import type { ExecutionFailures } from "@factory/execution/api/execution-failures";
import type { ResourceAttention } from "@factory/resources/api/resource-attention";
import type { ResourceFailures } from "@factory/resources/api/resource-failures";
import type { SteeringFailures } from "@factory/steering/api/steering-failures";
import type { WorkSituation } from "@factory/steering/api/work-situation";
import { damaged, note, table } from "./blocks.ts";
import type { Common, Part } from "./screen.ts";
import { effectTypes, steps } from "./tickets.ts";
import { nameOf } from "./works.ts";

/** What stopped, of each reading. null: it did not answer. */
export type Found = readonly [
  attention: Awaited<ReturnType<ResourceAttention["list"]>> | null,
  resources: Awaited<ReturnType<ResourceFailures["list"]>> | null,
  administration: Awaited<ReturnType<AdministrationFailures["list"]>> | null,
  execution: Awaited<ReturnType<ExecutionFailures["list"]>> | null,
  steering: Awaited<ReturnType<SteeringFailures["list"]>> | null,
  engineering: Awaited<ReturnType<EngineeringFailures["list"]>> | null,
];
/** The Works that they cite, by their units. null: Steering did not answer. */
export type Cited = ReadonlyMap<string, Awaited<ReturnType<WorkSituation["read"]>> | null>;

/** The records that nobody can read. `units`: of the Works that are left without them. */
const damagedIn = ([, resources, , execution, steering, engineering]: Found) => [
  ...(resources?.unreadable ?? []).map((one) => ({ ...one, units: [] })),
  ...(execution?.unreadable ?? []).map(({ run, unit }) => ({
    what: "a Execução do processo",
    id: run,
    units: [unit],
  })),
  ...(engineering?.unreadable ?? []).map((one) => ({ ...one, units: [one.id] })),
  ...(steering?.unreadable ?? []),
];

/** What cannot be read, and the Works that are left without it. */
const identitiesIn = (found: Found) =>
  new Set(damagedIn(found).flatMap(({ id, units }) => [id, ...units]));

/** Without the ones that only say that a record is damaged: it says so itself. */
function defectsIn(found: Found) {
  const [, resources, administration, execution, steering, engineering] = found;
  const unreadable = identitiesIn(found);
  const all = [
    ["Administração", administration],
    ["Recursos", resources],
    ["Execução", execution],
    ["Engenharia", engineering],
    ["Condução", steering],
  ] as const;
  return all.flatMap(([context, answer]) =>
    (answer?.failures ?? [])
      .filter(
        ({ object, operation }) =>
          operation !== "plan" || !object.split("/").some((part) => unreadable.has(part)),
      )
      .map((failure) => ({ context, ...failure })),
  );
}
type Steps = NonNullable<Found[4]>["steps"];
/** Without the ones that a defect or a damaged record holds, which are told there, and that `check` does not try again. A reading of the pull
 *  request that breaks is in no other list. */
function stepsIn(found: Found): Steps {
  const unreadable = identitiesIn(found);
  return (found[4]?.steps ?? []).filter(({ step, unit, fact }) =>
    fact.code === "internal-failure"
      ? step === "integration"
      : step !== "read-change" || !unreadable.has(unit),
  );
}

/** What does not go on, in a ticket or in one of its Works. */
const stoppedIn = (found: Found) => [
  ...stepsIn(found).map(({ step, ...rest }) => ({ what: steps[step], ...rest })),
  ...(found[4]?.effects ?? []).map(({ type, ...rest }) => ({
    what: effectTypes[type],
    unit: null,
    ...rest,
  })),
];

/** The units of the Works that are cited. */
export const unitsIn = (found: Found): readonly string[] => [
  ...(found[0]?.issues ?? []).flatMap(({ owner }) => owner?.unit ?? []),
  ...(found[3]?.unconfirmed ?? []).map(({ unit }) => unit),
  ...(found[4]?.steps ?? []).map(({ unit }) => unit),
];

/** How many wait for a person. The Factory still repeats a defect that is not exhausted. */
export const howMany = (found: Found): number =>
  (found[0]?.issues.length ?? 0) +
  (found[3]?.unconfirmed.length ?? 0) +
  damagedIn(found).length +
  stoppedIn(found).length +
  defectsIn(found).filter(({ exhausted }) => exhausted).length;

/** Where there may be more. */
export const notAnswered = ([
  attention,
  resources,
  administration,
  execution,
  steering,
  engineering,
]: Found): readonly Part[] => [
  ...(administration ? [] : ["Administração" as const]),
  ...(attention && resources ? [] : ["Recursos" as const]),
  ...(execution ? [] : ["Execução" as const]),
  ...(engineering ? [] : ["Engenharia" as const]),
  ...(steering ? [] : ["Condução" as const]),
];

const unreadIn = (cited: Cited): readonly Part[] =>
  [...cited.values()].includes(null) ? ["Condução"] : [];

export function problems(
  { found, cited }: { readonly found: Found; readonly cited: Cited },
  { installation, show }: Common,
): readonly Part[] {
  const named = (unit: string) => {
    const work = cited.get(unit);
    return work?.kind === "known" ? nameOf(work) : unit;
  };
  /** With the Work that it is of, if it is a cited one. */
  const objectOf = (object: string) => {
    const work = [...cited].find(([unit]) => object.includes(unit))?.[1];
    return work?.kind === "known" ? `${object} (${nameOf(work)})` : object;
  };
  const [attention, , , execution] = found;
  const issues = attention?.issues ?? [];
  const unconfirmed = execution?.unconfirmed ?? [];
  const stopped = stoppedIn(found);
  const unreadable = damagedIn(found);
  const defects = defectsIn(found);
  const missing = [...notAnswered(found), ...unreadIn(cited)];
  const isEmpty = [issues, unconfirmed, stopped, unreadable, defects, missing].every(
    ({ length }) => length === 0,
  );
  return [
    table(
      "Recursos",
      ["O que houve", "De quem", "Desde", "O que fazer"],
      issues.map(({ message, owner, since, action }) => [
        message,
        owner && named(owner.unit),
        show(since),
        action,
      ]),
      { next: issues.map(({ target }) => target && `factory resource ${target.id} verify`) },
    ),
    table(
      "Agentes sem fim confirmado",
      ["Invocação", "De quem", "O que fazer", "Desde"],
      unconfirmed.map(({ invocation, unit, text, since }) => [
        invocation,
        named(unit),
        text,
        show(since),
      ]),
    ),
    table(
      "Tickets e Trabalhos",
      ["O quê", "O que parou", "Desde", "Motivo"],
      stopped.map(({ ticket, unit, what, since, fact }) => [
        unit === null ? ticket.reference : named(unit),
        what,
        show(since),
        fact && fact.text,
      ]),
      {
        // Closed records refuse it.
        next: installation?.closedAt
          ? []
          : stopped.map(({ ticket }) => `factory ticket '${ticket.reference}' check`),
      },
    ),
    table(
      "Registros estragados",
      ["O quê", "Identidade"],
      unreadable.map(({ what, id }) => [what, id]),
      { next: unreadable.map(({ units }) => units.map((unit) => `factory work ${unit}`)) },
    ),
    ...(unreadable.length === 0 ? [] : [damaged()]),
    table(
      "Defeitos da Factory",
      ["Contexto", "O quê", "Operação", "Vezes", "Próxima tentativa", "Mensagem"],
      defects.map(({ context, object, operation, times, nextAt, message }) => [
        context,
        objectOf(object),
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
