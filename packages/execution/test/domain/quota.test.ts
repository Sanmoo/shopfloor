import { describe, expect, test } from "vitest";
import { quotaAfter, quotaNow } from "../../src/domain/quota.ts";

const failedAt = "2026-12-30T23:00:00.000Z";

describe("until when a model has no quota", () => {
  test.each([
    [
      "one minute after the hour that the provider says",
      "2026-12-31T04:00:00.000Z",
      "2026-12-31T04:01:00.000Z",
    ],
    ["the last hour that is believed", "2027-01-30T23:00:00.000Z", "2027-01-30T23:01:00.000Z"],
    [
      "later than 31 days: one hour after the failure",
      "2027-01-30T23:00:00.001Z",
      "2026-12-31T00:00:00.000Z",
    ],
    ["without an hour", null, "2026-12-31T00:00:00.000Z"],
    ["in the past", "2026-12-30T22:59:59.999Z", "2026-12-31T00:00:00.000Z"],
    ["at the instant of the failure", failedAt, "2026-12-31T00:00:00.000Z"],
  ])("%s", (_name, resetsAt, until) =>
    expect(quotaAfter(failedAt, resetsAt)).toEqual({ failedAt, until }),
  );
});

test("a clock that went back does not make the wait longer", () => {
  const quota = { failedAt, until: "2026-12-31T04:01:00.000Z" };
  for (const now of [failedAt, "2026-12-31T03:00:00.000Z", "2026-12-31T09:00:00.000Z"])
    expect(quotaNow(quota, now)).toBe(quota);
  expect(quotaNow(quota, "2026-12-29T10:00:00.000Z")).toEqual({
    failedAt: "2026-12-29T10:00:00.000Z",
    until: "2026-12-29T15:01:00.000Z",
  });
});
