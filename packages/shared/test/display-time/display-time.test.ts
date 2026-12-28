import { expect, test } from "vitest";
import { showInstant } from "../../src/display-time/index.ts";

test.each([
  ["2026-12-26T10:00:00.000Z", "UTC", "2026-12-26 10:00 UTC"],
  ["2026-12-26T10:00:59.999Z", "America/Sao_Paulo", "2026-12-26 07:00 -03:00"],
  ["2026-12-26T10:00:00.000Z", "-03:00", "2026-12-26 07:00 -03:00"],
  ["2026-07-01T12:00:00.000Z", "America/New_York", "2026-07-01 08:00 -04:00"],
  // The hour that repeats when daylight saving time ends.
  ["2026-11-01T05:30:00.000Z", "America/New_York", "2026-11-01 01:30 -04:00"],
  ["2026-11-01T06:30:00.000Z", "America/New_York", "2026-11-01 01:30 -05:00"],
  ["2026-12-26T10:00:00.000Z", "Asia/Kolkata", "2026-12-26 15:30 +05:30"],
])("%s, in %s, is %s", (instant, timeZone, text) => {
  expect(showInstant(instant, timeZone)).toBe(text);
});
