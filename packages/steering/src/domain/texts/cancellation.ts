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
  /** Whatever canceled it: with the ticket closed, the label admits nobody. */
  readonly isTicketClosed: boolean;
  readonly pullRequest: {
    readonly number: number;
    readonly branch: string;
    readonly isOpen: boolean;
    /** It was merged, and it is not a delivery. `into`: null when nobody knows where it went. `target`: where it had to go. */
    readonly merge: { readonly into: string | null; readonly target: string } | null;
  } | null;
  /** What the Installation keeps of the commits of this Work. `part`: something else was lost, or may still be. */
  readonly code: "whole" | "part" | "none";
  /** The last thing that an agent did could not be saved, and is still there. */
  readonly isAtRisk: boolean;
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

function codeOf({ cause, pullRequest, code }: Cancellation): string {
  if (pullRequest?.merge) {
    const { into, target } = pullRequest.merge;
    const merged = `O PR #${pullRequest.number} foi integrado`;
    return into === null
      ? `${merged}, e a Factory não conseguiu confirmar em que branch.`
      : `${merged} em ${quoted(into)}, e não em ${quoted(target)}. Não conta como entrega.`;
  }
  if (pullRequest) {
    const { number, branch } = pullRequest;
    const kept = `O PR #${number} e a branch ${quoted(branch)} ficam no GitHub. A Factory não cuida mais deles.`;
    // Another one was already delivered.
    if (cause.code === "delivered-elsewhere") return kept;
    return `${kept} Se o PR for integrado, o Ticket conta como entregue.`;
  }
  return codeKept[code];
}

const codeKept = {
  whole: "O código feito até aqui está guardado na Instalação. Quem a administra pode exportá-lo.",
  part: "Parte do código feito está guardada na Instalação. Quem a administra pode exportá-la.",
  none: "Nenhum código foi guardado.",
};

/** With the label again, the ticket would only hear a refusal. */
const isForAnother = ({ cause, pullRequest }: Cancellation): boolean =>
  cause.code === "delivered-elsewhere" ||
  (cause.code !== "has-sub-issues" && pullRequest?.merge?.into === null);

function restartOf(facts: Cancellation): string | null {
  const { cause, pullRequest, nextLabel, isTicketClosed } = facts;
  if (nextLabel === null) return null;
  if (isForAnother(facts)) return "Para uma demanda nova, abra outro Ticket.";
  if (cause.code === "has-sub-issues")
    return `Ponha a label ${quoted(nextLabel)} em cada sub-issue.`;
  const steps = [
    ...(isTicketClosed ? ["reabra o Ticket"] : []),
    ...(pullRequest?.isOpen ? [`feche o PR #${pullRequest.number}`] : []),
  ];
  const before = steps.length > 0 ? `${steps.join(", ")} e ` : "";
  return `Para recomeçar: ${before}ponha a label ${quoted(nextLabel)} de novo.`;
}

export function cancellationText(facts: Cancellation): string {
  const { cycle, isAtRisk, superseded } = facts;
  const lines = [
    codeOf(facts),
    isAtRisk
      ? "A Factory não conseguiu guardar o último trabalho do agente. Ele ainda está na Instalação, e quem a administra decide o que fazer com ele."
      : null,
    superseded.length > 0 ? `Estes Avisos não valem mais: ${listed(superseded)}.` : null,
    restartOf(facts),
  ];
  const shown = lines.filter((line) => line !== null).map((line) => `- ${line}`);
  return `**Trabalho w${cycle} cancelado**\n\n${reasonOf(facts)}\n\n${shown.join("\n")}`;
}
