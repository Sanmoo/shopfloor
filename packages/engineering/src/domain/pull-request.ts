/** One whose branch has the name that the Factory gave to the one of a unit. */
export type PullRequest = {
  readonly number: number;
  /** What GitHub never changes. */
  readonly node: string;
  readonly url: string;
  readonly state: "open" | "closed" | "merged";
  /** The branch that it goes to. */
  readonly base: string;
  /** Of the description. */
  readonly firstLine: string;
  /** The account that opened it is the one the Factory writes with. */
  readonly isByFactory: boolean;
  /** Its branch is in a fork, and only the name is the same. */
  readonly isFromFork: boolean;
};

/** The one of a unit. `state`: as it was last seen. */
export type Linked = Pick<PullRequest, "number" | "node" | "url" | "state">;

/** Whether the Factory created it for the unit. Somebody may have changed where it goes to. */
export const isOwn = ({ firstLine, isByFactory, isFromFork }: PullRequest, unit: string): boolean =>
  isByFactory &&
  !isFromFork &&
  new RegExp(`^<!-- factory:pull-request:[a-z0-9]{12} ${unit} -->$`).test(firstLine);
