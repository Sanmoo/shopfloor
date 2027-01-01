import { signature } from "./comment-text.ts";
import type { Written } from "./comment.ts";

/** Any comment of a pull request. */
export type PostedComment = Written & {
  /** The account that wrote it is the one the Factory writes with. */
  readonly isByFactory: boolean;
};

const markerOf = (unit: string) => new RegExp(`^<!-- factory:status:[a-z0-9]{12} ${unit} -->$`);

/**
 * The ones that the Factory wrote for the unit. Without a marker, the one that still says when the Factory wrote it: somebody took the marker
 * away. Any other may be of who uses the same App for something else.
 */
export function ownAmong(posted: readonly PostedComment[], unit: string): readonly Written[] {
  const firstLineOf = ({ body }: Written) => body.split(/\r?\n/, 1)[0]!;
  const byFactory = posted.filter(({ isByFactory }) => isByFactory);
  const marked = byFactory.filter((each) => markerOf(unit).test(firstLineOf(each)));
  const all = marked.length > 0 ? marked : byFactory.filter(({ body }) => body.includes(signature));
  return all.map(({ node, number, body }) => ({ node, number, body }));
}
