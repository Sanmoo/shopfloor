import { setTimeout as sleep } from "node:timers/promises";
import { Failure } from "./report.ts";

export type Looked<Found> = { readonly found: Found } | { readonly seen: string };

/**
 * Looks again and again until `look` finds it. The deadline also ends a look that does not answer. `what` goes to the
 * log of the job, and what was last seen, only to the diary.
 */
export async function waitFor<Found>(
  what: string,
  seconds: number,
  look: () => Promise<Looked<Found>>,
  everySeconds = 5,
): Promise<Found> {
  const ended = new AbortController();
  const deadline = sleep(seconds * 1000, "over" as const, { signal: ended.signal });
  let seen = "nada";
  try {
    for (;;) {
      const looked = await Promise.race([look(), deadline]);
      if (looked === "over") break;
      if ("found" in looked) return looked.found;
      seen = looked.seen;
      if ((await Promise.race([sleep(everySeconds * 1000), deadline])) === "over") break;
    }
  } finally {
    ended.abort();
  }
  throw new Failure(`esperei ${seconds} s, e não aconteceu: ${what}`, `Visto por último: ${seen}`);
}
