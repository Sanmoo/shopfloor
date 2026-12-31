/** Only the first names, and how many there are. */
export type Listed = { readonly total: number; readonly names: readonly string[] };
/** What is in the checkout after the agent stopped. */
export type CheckoutState = {
  /** null: it is not at a commit. */
  readonly head: string | null;
  /** The tip of the branch of the Work. null: the branch is gone. */
  readonly branch: string | null;
  readonly isOnBranch: boolean;
  readonly hasStash: boolean;
  /** A rebase, a merge or a cherry-pick. */
  readonly isOperationPending: boolean;
  /** Changed or deleted, in the index or out of it. */
  readonly uncommitted: Listed;
  /** New, and no `.gitignore` covers them. */
  readonly untracked: Listed;
  /** The folders with a Git repository of their own, whose content may be only in the sandbox. */
  readonly nested: Listed;
};

/** Who makes the commits that save what was not committed. Each one has a line that begins with the trailer. */
export const factoryEmail = "factory@users.noreply.invalid";
export const emergencyTrailer = "Factory-Emergency:";

export type Faults = {
  /** The commits of the Factory, by the author or by the trailer. */
  readonly emergencies: readonly string[];
  /** Over 100 MiB. */
  readonly largeFiles: readonly string[];
};
