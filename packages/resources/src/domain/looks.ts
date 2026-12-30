import { delay, effectCheck, type Series } from "@factory/shared/retry";

/** To look changes nothing in the provider, and so it goes on until one look concludes. */
const series: Series = { ...effectCheck, afterwards: 1800 };
const secondsAfter = (done: number) => delay(series, done)!;

/** The looks at one thing in the provider. `done`: how many passed. `nextAt`: the instant marked for the next one. */
export type Looks = { readonly since: string; readonly done: number; readonly nextAt: string };

/** The first look is due at once. */
export const beginLooks = (now: string): Looks => ({ since: now, done: 0, nextAt: now });

/** The first look waits for the first interval: now it could not conclude, or somebody else makes it. */
export const beginLooksLater = (now: string): Looks => afterLook(beginLooks(now), now);

export function isLookDue({ done, nextAt }: Looks, now: string): boolean {
  if (done === 0) return true;
  const missing = Temporal.Instant.from(now).until(nextAt).total("seconds");
  // More than the interval only if the clock went back.
  return missing <= 0 || missing > secondsAfter(done - 1);
}

/** The next look counts from the instant marked for this one. The ones whose instant already passed are not made. */
export function afterLook({ since, done, nextAt: marked }: Looks, now: string): Looks {
  const present = Temporal.Instant.from(now);
  let next = Temporal.Instant.from(marked);
  let passed = done;
  do {
    next = next.add({ seconds: secondsAfter(passed) });
    passed += 1;
  } while (Temporal.Instant.compare(next, present) <= 0);
  const latest = present.add({ seconds: secondsAfter(passed - 1) });
  const isBeyond = Temporal.Instant.compare(next, latest) > 0;
  const nextAt = (isBeyond ? latest : next).toString({ fractionalSecondDigits: 3 });
  return { since, done: passed, nextAt };
}
