import type { Profile } from "./process.ts";

/** The quota is of the subscription, and each model may have its own. */
export type ModelOfAccount = Pick<Profile, "provider" | "credential" | "model">;
export const accountOf = ({ provider, credential, model }: ModelOfAccount): ModelOfAccount => ({
  provider,
  credential,
  model,
});
/** `until`: when the model is tried again. */
export type Quota = { readonly failedAt: string; readonly until: string };

/** The provider says the hour, and its clock is not the one of this machine. */
const margin = { minutes: 1 };
/** Without an hour that makes sense. */
const guess = { hours: 1 };
const longest = { hours: 31 * 24 };

const textOf = (instant: Temporal.Instant) => instant.toString({ fractionalSecondDigits: 3 });

export function quotaAfter(failedAt: string, resetsAt: string | null): Quota {
  const failed = Temporal.Instant.from(failedAt);
  const reset = resetsAt === null ? failed : Temporal.Instant.from(resetsAt);
  const makesSense =
    Temporal.Instant.compare(reset, failed) > 0 &&
    Temporal.Instant.compare(reset, failed.add(longest)) <= 0;
  return { failedAt, until: textOf(makesSense ? reset.add(margin) : failed.add(guess)) };
}

/** When the clock went back, to before the failure, the wait is counted again from now: it would be longer than it was. */
export function quotaNow(quota: Quota, now: string): Quota {
  if (now >= quota.failedAt) return quota;
  const wait = Temporal.Instant.from(quota.failedAt).until(quota.until);
  return { failedAt: now, until: textOf(Temporal.Instant.from(now).add(wait)) };
}
