import { expect, test } from "vitest";
import { createQuotas } from "../../src/application/quotas.ts";
import { modelKey, nothing, recordsInMemory } from "../doubles/records.ts";
import { endless } from "../doubles/writes.ts";
import { profile } from "../invocation.ts";

test("what the team reads about a wait: the first model to have quota again, and when", () => {
  const kept = nothing();
  const { records } = recordsInMemory(kept, endless());
  const quotas = createQuotas({ records, now: () => "2026-12-30T10:00:00.000Z" });
  const models = ["claude-opus-5-5", "claude-haiku-5-5"].map((model) => ({ ...profile, model }));
  const [opus, haiku] = models as [typeof profile, typeof profile];
  const failedAt = "2026-12-30T09:00:00.000Z";
  kept.quotas.set(modelKey(opus), { failedAt, until: "2026-12-30T12:01:00.000Z" });
  expect(quotas.delay(models)).toBeNull();
  kept.quotas.set(modelKey(haiku), { failedAt, until: "2026-12-30T11:01:00.000Z" });
  expect(quotas.delay(models)).toEqual(quotas.delay(models.toReversed()));
  expect(quotas.delay(models)).toEqual({
    reason: {
      code: "model-quota",
      text: "A cota de claude-haiku-5-5 acabou. A Factory continua sozinha às 2026-12-30 11:01 UTC.",
    },
    until: "2026-12-30T11:01:00.000Z",
  });
  expect(quotas.delay([opus])).toMatchObject({ until: "2026-12-30T12:01:00.000Z" });
});
