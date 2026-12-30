import { type Marker, markerIn, markerStart } from "../texts/publication.ts";

/** A comment in the ticket. */
export type Comment = {
  /** Larger in the newer one. */
  readonly id: number;
  readonly createdAt: string;
  /** Whether the account of the Factory wrote it. */
  readonly isOwn: boolean;
  readonly body: string;
};

export type Recognized =
  | { readonly kind: "publication"; readonly marker: Marker }
  /** Of another Release, or of another ticket. `marker`: null when it is of no form that this one writes. */
  | { readonly kind: "unregistered"; readonly marker: Marker | null }
  /** The Factory wrote it, and it says nothing to the Factory. */
  | { readonly kind: "nothing" }
  /** Of who wrote it, whatever it says of itself. */
  | { readonly kind: "ordinary" };

/** `publications`: the identities that are registered in the ticket. */
export function recognize({ isOwn, body }: Comment, publications: readonly string[]): Recognized {
  if (!isOwn) return { kind: "ordinary" };
  if (!body.startsWith(markerStart)) return { kind: "nothing" };
  const marker = markerIn(body);
  return marker !== null && publications.includes(marker.id)
    ? { kind: "publication", marker }
    : { kind: "unregistered", marker };
}

/** Of two copies, the older one counts. */
export const publicationIn = (comments: readonly Comment[], id: string): Comment | undefined =>
  comments
    .toSorted((one, other) => one.id - other.id)
    .find((comment) => recognize(comment, [id]).kind === "publication");
