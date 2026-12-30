import type { Clock } from "@factory/shared/clock";
import type { Within } from "../application/resource-work.ts";

export const createWithin =
  (clock: Clock): Within =>
  async (seconds, work) => {
    const ended = new AbortController();
    const deadline = async () => {
      await clock.sleep(seconds * 1000, ended.signal);
      return undefined;
    };
    try {
      return await Promise.race([work(), deadline()]);
    } finally {
      ended.abort();
    }
  };
