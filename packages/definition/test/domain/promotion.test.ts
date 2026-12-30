import { expect, test } from "vitest";
import { causeBetween } from "../../src/domain/promotion.ts";

test("of everything that changed, the cause is the Configuration, then the Definition, then a binding", () => {
  const before = {
    configuration: { branch: "trunk" },
    applied: null,
    revisions: { steering: "1" },
  };
  const bound = { ...before, revisions: { steering: "2" } };
  const promoted = { ...bound, applied: `acme/factory-definition@${"1".repeat(40)}` } as const;
  const reconfigured = { ...promoted, configuration: { branch: "next" } };

  const causes = [before, bound, promoted, reconfigured].map((now) => causeBetween(before, now));
  expect(causes).toEqual([null, "binding", "definition", "configuration"]);
});
