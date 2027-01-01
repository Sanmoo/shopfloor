import type {
  DamagedWork,
  WorkOutcome,
  WorkSituation,
  WorkSummary,
} from "@factory/steering/api/work-situation";
import type { Block } from "./api/types.ts";
import { damaged, onlyNewest, table } from "./blocks.ts";
import type { Common, Part } from "./screen.ts";
import { spentOn } from "./spent.ts";

export const outcomes: Record<WorkOutcome["kind"], string> = {
  delivered: "entregue",
  canceled: "cancelado",
};

/** What a list answered. null: it did not. */
export type WorkList = Awaited<ReturnType<WorkSituation["list"]>> | null;

/** As people call it. */
export const nameOf = ({ ticket, cycle }: Pick<WorkSummary, "ticket" | "cycle">) =>
  `${ticket.reference} w${cycle}`;

/** What came of it or, until then, what it does and what it waits for in the queue. And since when. */
export const momentOf = (
  { status, queue, outcome, retainedSince }: WorkSummary,
  show: Common["show"],
): readonly [string, string] =>
  outcome
    ? [
        `${outcomes[outcome.kind]}${retainedSince === null ? "" : ", com progresso por guardar"}`,
        show(outcome.at),
      ]
    : [[status.text, queue?.waitsFor?.text ?? []].flat().join(": "), show(status.since)];

type Works = readonly (WorkSummary | DamagedWork)[];

export const readableIn = (works: Works): readonly WorkSummary[] =>
  works.flatMap((one) => ("unreadable" in one ? [] : one));

/** A warning for each one that cannot be read, which may be in more than one list. */
export const damagedWorks = (works: Works): readonly Block[] =>
  [...new Set(works.flatMap((one) => ("unreadable" in one ? one.unit : [])))].map((unit) =>
    damaged(`O registro do Trabalho ${unit} está estragado. `),
  );

/** `answer`: of the ended ones, with one more than `limit`, if there is. */
export function works(
  answer: WorkList,
  { show }: Common,
  { ended, limit }: { readonly ended: boolean; readonly limit: number },
): readonly Part[] {
  if (!answer) return ["Condução"];
  const hasMore = ended && answer.works.length > limit;
  const listed = hasMore ? answer.works.slice(0, limit) : answer.works;
  const warnings = damagedWorks(listed);
  const none = ended ? "Nenhum Trabalho encerrado." : "Nenhum Trabalho ativo.";
  return [
    table(
      null,
      ended
        ? ["Trabalho", "Título", "Desfecho", "Fim", "Gasto"]
        : ["Trabalho", "Título", "Estado", "Desde", "Gasto"],
      readableIn(listed).map((work) => [
        nameOf(work),
        work.ticket.title,
        ...momentOf(work, show),
        spentOn(work.spent),
      ]),
      { main: ended ? "Desfecho" : "Estado", empty: warnings.length === 0 ? none : null },
    ),
    ...warnings,
    ...(hasMore ? [onlyNewest(limit)] : []),
  ];
}
