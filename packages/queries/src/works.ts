import type { WorkOutcome, WorkSituation } from "@factory/steering/api/work-situation";
import { damaged, onlyNewest, table } from "./blocks.ts";
import type { Common, Part } from "./screen.ts";
import { spentOn } from "./spent.ts";

export const outcomes: Record<WorkOutcome["kind"], string> = {
  delivered: "entregue",
  canceled: "cancelado",
};

/** `answer`: of the ended ones, with one more than `limit`, if there is. */
export function works(
  answer: Awaited<ReturnType<WorkSituation["list"]>> | null,
  { show }: Common,
  { ended, limit }: { readonly ended: boolean; readonly limit: number },
): readonly Part[] {
  if (!answer) return ["Condução"];
  const hasMore = ended && answer.works.length > limit;
  const listed = hasMore ? answer.works.slice(0, limit) : answer.works;
  const readable = listed.flatMap((one) => ("unreadable" in one ? [] : one));
  const warnings = listed.flatMap((one) =>
    "unreadable" in one ? damaged(`O registro do Trabalho ${one.unit} está estragado. `) : [],
  );
  const none = ended ? "Nenhum Trabalho encerrado." : "Nenhum Trabalho ativo.";
  return [
    table(
      null,
      ended
        ? ["Trabalho", "Título", "Desfecho", "Fim", "Gasto"]
        : ["Trabalho", "Título", "Estado", "Desde", "Gasto"],
      readable.map(({ ticket, cycle, status, queue, outcome, spent, retainedSince }) => [
        `${ticket.reference} w${cycle}`,
        ticket.title,
        ...(outcome
          ? [
              `${outcomes[outcome.kind]}${retainedSince === null ? "" : ", com progresso por guardar"}`,
              show(outcome.at),
            ]
          : [[status.text, queue?.waitsFor?.text ?? []].flat().join(": "), show(status.since)]),
        spentOn(spent),
      ]),
      { main: ended ? "Desfecho" : "Estado", empty: warnings.length === 0 ? none : null },
    ),
    ...warnings,
    ...(hasMore ? [onlyNewest(limit)] : []),
  ];
}
