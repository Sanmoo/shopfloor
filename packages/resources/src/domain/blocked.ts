import { afterSilence, type Waiting } from "./reason.ts";

/** What holds a creation, or the reading that comes before it. */
export type Cause = Exclude<Waiting, "withheld">;
/** `since`: when that cause was first met. It stays while another try, which may meet it again, is under way. */
export type Blocked = { readonly cause: Cause; readonly since: string };

/** What still blocks, after one more try. `waiting`: why it did not go on. null: nothing was in its way so far. */
export function blockedAfter(
  blocked: Blocked | null,
  waiting: Waiting | null,
  now: string,
): Blocked | null {
  switch (waiting) {
    case "provider-limit":
    case "key-missing":
    case "other-account":
    case "key-refused":
      return blocked?.cause === waiting ? blocked : { cause: waiting, since: now };
    case "provider-silent":
      // It said nothing of what was in the way before.
      return blocked && afterSilence(blocked.cause) ? blocked : { cause: waiting, since: now };
    case "withheld":
    case null:
      // The key served. Only what is sent next proves that there is room.
      return blocked?.cause === "provider-limit" ? blocked : null;
  }
}

type Held = { readonly waiting: Waiting | null; readonly blocked: Blocked | null };
/** Why it does not go on now. null: it does. */
export function wait<One extends Held>(one: One, waiting: Waiting | null, now: string): One {
  const blocked = blockedAfter(one.blocked, waiting, now);
  return one.waiting === waiting && one.blocked === blocked ? one : { ...one, waiting, blocked };
}
