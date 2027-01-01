import type { Fact } from "../ticket/observation.ts";
import { isRestricted, type Standing, type Work } from "./work.ts";

export type Answer =
  | { readonly kind: "yes" }
  | { readonly kind: "no"; readonly reason: Fact }
  | { readonly kind: "inconclusive" };

const no = (code: string, text: string): Answer => ({ kind: "no", reason: { code, text } });
const inconclusive: Answer = { kind: "inconclusive" };
const nothingRead: Standing = { withdrawal: null, deliveredElsewhere: null, isKnown: false };

/**
 * Whether the run may go on now: the first row that holds. `standing`: null when nobody can read the ticket.
 * The texts are fixed, because they appear in the pull request: nothing that anybody wrote may be in them.
 */
export function answerTo(run: string, work: Work, standing: Standing | null): Answer {
  const { withdrawal, deliveredElsewhere, isKnown } = standing ?? nothingRead;
  const rows: readonly (readonly [holds: boolean, answer: Answer])[] = [
    [work.status === "ended", no("work-ended", "o Trabalho terminou")],
    [work.status === "ending", no("work-ending", "o Trabalho está sendo encerrado")],
    [work.currentRun?.run !== run, no("run-replaced", "outra execução tomou o lugar desta")],
    [withdrawal !== null, no("ticket-withdrawn", "o Ticket não autoriza mais este Trabalho")],
    [
      deliveredElsewhere !== null,
      no("delivered-elsewhere", "outro Trabalho deste Ticket já foi entregue"),
    ],
    [!isKnown, inconclusive],
    [isRestricted(work, "interrupted"), no("interrupted", "uma pessoa interrompeu o Trabalho")],
    [
      isRestricted(work, "checking-integration"),
      no("checking-integration", "a Factory confere se o PR já foi integrado"),
    ],
    [work.currentRun?.level !== "free", no("held", "o Trabalho está suspenso")],
  ];
  return rows.find(([holds]) => holds)?.[1] ?? { kind: "yes" };
}
