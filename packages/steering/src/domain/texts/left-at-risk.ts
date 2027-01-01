import type { Risk } from "../work/run.ts";
import { commandLine } from "./command.ts";
import { people, riskText } from "./notice.ts";

/** What a delivered Work still has in a sandbox, and holds its slot. */
export type LeftAtRisk = {
  readonly unit: string;
  readonly cycle: number;
  /** The number of the one that was merged. */
  readonly pullRequest: number;
  readonly risk: Pick<Risk, "cause" | "atRisk" | "dataMissing">;
};

/** `ticket`: its reference, as it is now. */
export function leftAtRiskText({ cycle, pullRequest, risk }: LeftAtRisk, ticket: string): string {
  const line = (form: "check" | `w${number} discard`) =>
    `na CLI da Instalação, \`${commandLine(ticket, form)}\``;
  return `**O PR #${pullRequest} foi integrado, e parte do trabalho ficou por guardar**

${riskText(risk)} O que está em risco não entrou no PR. Enquanto isso não se resolve, o Trabalho w${cycle} continua a ocupar uma Vaga.

**Quem resolve:** ${people.installation}

- Corrija a causa. Depois, ${line("check")}: tenta guardar de novo.
- Para aceitar a perda, ${line(`w${cycle} discard`)}: mostra o que se perde e dá o código.`;
}
