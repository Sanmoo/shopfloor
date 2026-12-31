import { later } from "../trouble.ts";
import { hasLabel } from "./observation.ts";
import type { WrittenComment } from "./request.ts";

export type Person = Pick<WrittenComment, "author" | "isPerson" | "association">;

/** Who wrote the title and the body of a ticket. GitHub says every instant only to the second. */
export type Authorship = {
  readonly openedBy: Person;
  /** Of the body, and of the title. */
  readonly changes: readonly (Person & { readonly at: string })[];
  /** Each time that a label was put. */
  readonly labelings: readonly { readonly label: string; readonly at: string }[];
};

/** Who changed the title or the body after the label was last put. null: nobody knows when that was. */
export function changedAfter(
  { changes, labelings }: Omit<Authorship, "openedBy">,
  label: string,
): readonly Person[] | null {
  const put = labelings
    .filter((one) => hasLabel([one.label], label))
    .map(({ at }) => at)
    .reduce(later, "");
  // Of two in the same second nobody knows the order, and who put the label may not have seen the change.
  return put ? changes.filter(({ at }) => at >= put) : null;
}
