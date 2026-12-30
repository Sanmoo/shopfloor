import { listed, quoted } from "./parts.ts";

export type Cancellation = {
  readonly cycle: number;
  readonly unit: string;
  readonly cause:
    | {
        readonly code:
          | "canceled-by-operator"
          | "label-removed"
          | "ticket-closed"
          | "has-sub-issues";
      }
    /** `cycle`: the one whose pull request was merged. */
    | {
        readonly code: "delivered-elsewhere";
        readonly cycle: number;
        readonly pullRequestUrl: string;
      };
  /** The one that the Work was bound to. */
  readonly label: string;
  /** The one that admits a ticket now. null: the source left the Definition, and nobody can start again. */
  readonly nextLabel: string | null;
  readonly pullRequest: {
    readonly number: number;
    readonly branch: string;
    readonly isOpen: boolean;
  } | null;
  /** The Installation keeps commits of this Work. */
  readonly hasCode: boolean;
  /** The notices that were still open: `a1`. */
  readonly superseded: readonly string[];
};

function reasonOf({ cause, label }: Cancellation): string {
  switch (cause.code) {
    case "canceled-by-operator":
      return "O cancelamento foi pedido na Instalação da Factory.";
    case "label-removed":
      return `A label ${quoted(label)} foi retirada.`;
    case "ticket-closed":
      return "O Ticket foi fechado.";
    case "has-sub-issues":
      return "O Ticket ganhou sub-issues.";
    case "delivered-elsewhere":
      return `O PR ${cause.pullRequestUrl}, do Trabalho w${cause.cycle}, foi integrado, e o Ticket conta como entregue.`;
  }
}

function codeOf({ cause, pullRequest, hasCode }: Cancellation): string {
  if (pullRequest) {
    const { number, branch } = pullRequest;
    const kept = `O PR #${number} e a branch ${quoted(branch)} ficam no GitHub. A Factory não cuida mais deles.`;
    // Another one was already delivered.
    if (cause.code === "delivered-elsewhere") return kept;
    return `${kept} Se o PR for integrado, o Ticket conta como entregue.`;
  }
  return hasCode
    ? "O código feito até aqui está guardado na Instalação. Quem a administra pode exportá-lo."
    : "Nenhum código foi guardado.";
}

function restartOf({ cause, pullRequest, nextLabel }: Cancellation): string | null {
  if (nextLabel === null) return null;
  const { code } = cause;
  if (code === "delivered-elsewhere") return "Para uma demanda nova, abra outro Ticket.";
  if (code === "has-sub-issues") return `Ponha a label ${quoted(nextLabel)} em cada sub-issue.`;
  const steps = [
    ...(code === "ticket-closed" ? ["reabra o Ticket"] : []),
    ...(pullRequest?.isOpen ? [`feche o PR #${pullRequest.number}`] : []),
  ];
  const before = steps.length > 0 ? `${steps.join(", ")} e ` : "";
  return `Para recomeçar: ${before}ponha a label ${quoted(nextLabel)} de novo.`;
}

export function cancellationText(facts: Cancellation): string {
  const { cycle, superseded } = facts;
  const lines = [
    codeOf(facts),
    superseded.length > 0 ? `Estes Avisos não valem mais: ${listed(superseded)}.` : null,
    restartOf(facts),
  ];
  const shown = lines.filter((line) => line !== null).map((line) => `- ${line}`);
  return `**Trabalho w${cycle} cancelado**\n\n${reasonOf(facts)}\n\n${shown.join("\n")}`;
}
