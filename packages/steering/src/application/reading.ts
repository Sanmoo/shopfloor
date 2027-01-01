import type { Repository } from "../domain/source.ts";
import { type Effect, isComment, type Pass } from "../domain/ticket/effect.ts";
import { hasLabel } from "../domain/ticket/observation.ts";
import { publicationIn } from "../domain/ticket/publication.ts";
import { type Ticket, ticketId } from "../domain/ticket/ticket.ts";
import { later, type Refusal } from "../domain/trouble.ts";
import type { Place, Purpose, ReadItem, Tracker } from "./ports.ts";

type Found = Extract<ReadItem, { kind: "found" }>;
/** In one step. */
const mostReadings = 3;

/** What GitHub has of an effect. */
export type Seen =
  | Refusal
  /** The ticket left the source, or was deleted. */
  | { readonly kind: "gone" }
  /** `comment`: its identity, or null when it is none. */
  | { readonly kind: "there"; readonly comment: number | null }
  /** The step may not read more. */
  | { readonly kind: "partial"; readonly pass: Pass }
  | {
      readonly kind: "absent";
      readonly place: Place;
      /** As the ticket writes the label to remove. */
      readonly label: string | null;
      readonly startedAt: string;
      /** When the newest comment was written. */
      readonly readTo: string | null;
    };

const failed = { kind: "failed", notBefore: null } as const;
/** `owner/name`, of `owner/name#41`. */
export const nameIn = (reference: string) => reference.slice(0, reference.lastIndexOf("#"));

const labelIn = ({ labels }: Found, { intention }: Effect): string | null =>
  (intention.type === "admission-label" &&
    labels.find((label) => hasLabel([label], intention.label))) ||
  null;

/** The readings of one step. */
export function readerOf(
  { tracker, now }: { readonly tracker: Tracker; readonly now: () => string },
  id: string,
  ticket: Ticket,
  signal: AbortSignal,
) {
  let left = mostReadings;

  /** The issue did not come. `repository`: what came of its own. */
  async function readMissing(repository: Repository | undefined) {
    if (repository?.number !== ticket.source) return failed;
    left -= 1;
    const { name } = repository;
    const answer = await tracker.readMissing({ name, number: ticket.number, signal });
    return answer.kind === "gone" ? ({ kind: "gone" } as const) : answer;
  }

  async function readItem(purpose: Purpose): Promise<Found | Refusal | { kind: "gone" }> {
    left -= 1;
    const { refusal, sources, items } = await tracker.readBatch({
      purpose,
      // Its repository says what it means that the issue does not come.
      sources: [{ repository: nameIn(ticket.page.reference), node: null, label: null }],
      nodes: [ticket.node],
      signal,
    });
    const [item] = items;
    if (item?.kind === "found")
      return ticketId(item.repository, item.issue) === id ? item : { kind: "gone" };
    return refusal ?? (item?.kind === "missing" ? readMissing(sources[0]?.repository) : failed);
  }

  /** From the last page that was read on. By the instant, and not by the number of the page: who deletes a comment moves the others. */
  async function readComments(
    effect: Effect,
    { startedAt, from: first }: Pass,
    place: Place,
    purpose: Purpose,
  ): Promise<Seen> {
    let from = first;
    while (left > 0) {
      left -= 1;
      const page = await tracker.readComments({ ...place, from, purpose, signal });
      if (page.kind !== "read") return page;
      const found = publicationIn(page.comments, effect.id);
      if (found) return { kind: "there", comment: found.id };
      const newest = page.comments.map(({ createdAt }) => createdAt).reduce(later, from ?? "");
      if (!page.hasMore)
        return { kind: "absent", place, label: null, startedAt, readTo: newest || null };
      // A page only of older comments that were edited says nothing of the next one.
      if (!newest || newest === from) return failed;
      from = newest;
    }
    return { kind: "partial", pass: { startedAt, from } };
  }

  return {
    async look(effect: Effect): Promise<Seen> {
      const startedAt = now();
      const purpose = effect.sending === null ? "verification" : "reconciliation";
      const item = await readItem(purpose);
      if (item.kind !== "found") return item;
      const place = { name: nameIn(item.page.reference), number: item.number };
      if (isComment(effect))
        return readComments(
          effect,
          effect.pass ?? { startedAt, from: effect.readFrom },
          place,
          purpose,
        );
      const label = labelIn(item, effect);
      const isDone = effect.intention.type === "close" ? !item.isOpen : label === null;
      if (isDone) return { kind: "there", comment: null };
      return { kind: "absent", place, label, startedAt, readTo: null };
    },

    /** After GitHub accepted it. */
    async lookAgain(
      effect: Effect,
      { place, readTo }: Extract<Seen, { kind: "absent" }>,
    ): Promise<Seen> {
      if (!isComment(effect)) return this.look(effect);
      return readComments(effect, { startedAt: now(), from: readTo }, place, "reconciliation");
    },
  };
}
