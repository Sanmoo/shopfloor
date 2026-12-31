import { delay, observation } from "@factory/shared/retry";

/** What GitHub never changes. */
export type RepositoryIdentity = { readonly number: number; readonly node: string };

/** Where the local repository keeps a commit for the unit. It is never deleted. */
export const unitRef = ({ unit, commit }: { unit: string; commit: string }) =>
  `refs/units/${unit}/${commit}`;

/** The first copy, while it is still to be done. */
export type PendingCopy = {
  readonly branch: string;
  readonly askedAt: string;
  /** In a row. */
  readonly failures: number;
  /** The last one. */
  readonly failedAt: string | null;
  /** Somebody already received that the copy fails. */
  readonly wasTold: boolean;
};

/** `name`: `owner/name`, as it was in the last reading. */
export type Repository = RepositoryIdentity & {
  readonly name: string;
  readonly pending: PendingCopy | null;
};

export const isFailing = ({ failures }: PendingCopy): boolean => failures >= 3;

/** A request for the copy, with a branch that exists now. Who comes after somebody was told that it fails has it tried at once. */
export function asked(pending: PendingCopy | null, branch: string, at: string): PendingCopy {
  if (pending !== null && !pending.wasTold) return { ...pending, branch };
  return { branch, askedAt: at, failures: 0, failedAt: null, wasTold: false };
}

export const failed = (pending: PendingCopy, at: string): PendingCopy => ({
  ...pending,
  failures: pending.failures + 1,
  failedAt: at,
});

/** When to try again. null: now. */
export function nextTry(
  { failures, failedAt }: PendingCopy,
  now: Temporal.Instant,
): Temporal.Instant | null {
  if (failedAt === null) return null;
  const seconds = delay(observation, failures - 1)!;
  const next = Temporal.Instant.from(failedAt).add({ seconds });
  const missing = now.until(next).total("seconds");
  // More than the interval only if the clock went back.
  return missing <= 0 || missing > seconds ? null : next;
}
