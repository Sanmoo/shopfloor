import { delay, observation } from "@factory/shared/retry";

/** Why a reading of GitHub did not conclude. `limited`: nothing was asked. */
export type Refusal =
  | { readonly kind: "failed"; readonly notBefore: string | null }
  | { readonly kind: "limited"; readonly until: string };

/** What did not conclude, and when it is tried again. `failures`: in a row. A limit is not one. */
export type Trouble = {
  readonly failures: number;
  readonly retryAt: string;
  readonly isLimited: boolean;
};

export const secondsAfter = (instant: string, seconds: number): string =>
  Temporal.Instant.from(instant).add({ seconds }).toString({ fractionalSecondDigits: 3 });

/** The order of the text of an instant is the order of time. */
export const later = (one: string, other: string): string => (one > other ? one : other);

/** The cycle that did not conclude something. `next`: when the following one starts. Nothing is tried again before it. */
export type Try = { readonly startedAt: string; readonly next: string };

export function troubled(before: Trouble | null, why: Refusal, { startedAt, next }: Try): Trouble {
  const failures = before?.failures ?? 0;
  if (why.kind === "limited") return { failures, retryAt: later(next, why.until), isLimited: true };
  const retryAt = later(next, secondsAfter(startedAt, delay(observation, failures)!));
  return {
    failures: failures + 1,
    retryAt: later(retryAt, why.notBefore ?? retryAt),
    isLimited: false,
  };
}

/** Of several that refused the same try. A limit does not hide a failure. */
export const worst = (all: readonly Refusal[]): Refusal =>
  all.find(({ kind }) => kind === "failed") ?? all[0]!;

/** `last`: when the cycle before this one started. If it is still to come, the clock went back, and no recorded instant counts. */
export const isDue = (
  { retryAt }: Pick<Trouble, "retryAt">,
  now: string,
  last: string | null,
): boolean => retryAt <= now || (last !== null && last > now);
