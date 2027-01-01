import type { Written } from "./comment.ts";

/** Any comment of a pull request. */
export type PostedComment = Written & {
  /** The account that wrote it is the one the Factory writes with. */
  readonly isByFactory: boolean;
};

const markerOf = (unit: string) => new RegExp(`^<!-- factory:status:[a-z0-9]{12} ${unit} -->$`);

/**
 * The ones that the Factory wrote for the unit. Without a marker, somebody wrote one of them again: the Factory has nothing else to say in the
 * pull request of a unit.
 */
export function ownAmong(posted: readonly PostedComment[], unit: string): readonly Written[] {
  const firstLineOf = ({ body }: Written) => body.split(/\r?\n/, 1)[0]!;
  const byFactory = posted.filter(({ isByFactory }) => isByFactory);
  const marked = byFactory.filter((each) => markerOf(unit).test(firstLineOf(each)));
  const all = marked.length > 0 ? marked : byFactory;
  return all.map(({ node, number, body }) => ({ node, number, body }));
}
