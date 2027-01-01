import { showInstant } from "@factory/shared/display-time";
import { quoted } from "../texts/parts.ts";

/** `text` is ready to be shown to the team. */
export type Fact = { readonly code: string; readonly text: string };

export type ForeignPullRequest = { readonly url: string; readonly isMerged: boolean };

/** The item of a ticket, as the tracker showed it. */
export type Item =
  | {
      readonly kind: "found";
      readonly isOpen: boolean;
      /** By the identity of the repository, which a new name does not change. */
      readonly isInSource: boolean;
      /** Open or closed. */
      readonly hasSubIssues: boolean;
      /** All of them: one that is not here was not there. */
      readonly labels: readonly string[];
    }
  /** Proved: it was deleted, or transferred. An item that only did not come is `item-unread`. */
  | { readonly kind: "gone" };

/** What a reading proved. */
export type Observation = {
  readonly kind: "observed";
  /** When the request was sent, and not when the answer came. */
  readonly sentAt: string;
  readonly item: Item;
};

/** What a reading of the item gave. The ones that prove nothing are not an Observation, and never take the place of one. */
export type Reading =
  | Observation
  /** It did not come, or came with an error. */
  | { readonly kind: "item-unread" }
  | { readonly kind: "batch-failed"; readonly retryAt: string }
  | { readonly kind: "rate-limited"; readonly until: string };

export type Authorization =
  | { readonly state: "authorized"; readonly fact: null }
  | { readonly state: "withdrawn" | "inconclusive"; readonly fact: Fact };

/** `kept` itself when `seen` is not newer. */
export const latest = (kept: Observation, seen: Observation): Observation =>
  // The order of the text of an instant is the order of time.
  seen.sentAt > kept.sentAt ? seen : kept;

/** GitHub does not tell the case of a label apart. */
export function hasLabel(labels: readonly string[], label: string): boolean {
  const wanted = label.toLowerCase();
  return labels.some((found) => found.toLowerCase() === wanted);
}

/** Also of a ticket whose source is not in the Definition any more. */
export const outOfSource: Fact = {
  code: "out-of-source",
  text: "o Ticket saiu da fonte ou foi apagado",
};

/** Why the item no longer authorizes. The order says which cause counts when there are more than one. */
function withdrawalOf(item: Item, label: string): Fact | null {
  // A merge closes the ticket: who cancels has to look at the pull request first, whatever else changed.
  if (item.kind === "found" && !item.isOpen) {
    return { code: "ticket-closed", text: "o Ticket foi fechado" };
  }
  if (item.kind === "gone" || !item.isInSource) {
    return outOfSource;
  }
  // Before the label: to put it back would not be enough.
  if (item.hasSubIssues) return { code: "has-sub-issues", text: "o Ticket ganhou sub-issues" };
  if (hasLabel(item.labels, label)) return null;
  return { code: "label-removed", text: `a label ${quoted(label)} foi retirada` };
}

/** Why nobody knows what the item, or its source, is now. */
export function inconclusive(reading: Exclude<Reading, Observation>): Fact {
  const code = reading.kind;
  switch (reading.kind) {
    case "item-unread":
      return { code, text: "o GitHub não respondeu sobre este Ticket" };
    case "batch-failed": {
      const retry = showInstant(reading.retryAt, "UTC");
      return { code, text: `a última leitura do GitHub falhou; nova tentativa em ${retry}` };
    }
    case "rate-limited":
      return {
        code,
        text: `o GitHub limitou as chamadas até ${showInstant(reading.until, "UTC")}`,
      };
  }
}

/** `label`: the one that the Work was bound to, and not the one of the applied Definition. */
export function authorizationOf(reading: Reading, label: string): Authorization {
  if (reading.kind !== "observed") return { state: "inconclusive", fact: inconclusive(reading) };
  const fact = withdrawalOf(reading.item, label);
  return fact === null ? { state: "authorized", fact } : { state: "withdrawn", fact };
}
