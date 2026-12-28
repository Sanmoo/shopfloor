import type { NotConfigured } from "./types.ts";

export type TimeZone = {
  /** An IANA name, 'UTC' or a fixed difference, as '-03:00'. For `showInstant`. Whoever gets `not-configured` uses 'UTC'. */
  current(): Promise<{ readonly kind: "configured"; readonly timeZone: string } | NotConfigured>;
};
