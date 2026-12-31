import type { Clock } from "@factory/shared/clock";
import type { SetAlarm } from "../application/ports.ts";

export const alarmsOf =
  (clock: Clock): SetAlarm =>
  (ms) => {
    const early = new AbortController();
    return { rung: clock.sleep(ms, early.signal), ring: () => early.abort() };
  };
