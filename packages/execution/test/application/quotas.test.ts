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

test("the clock went back: who only reads the wait records nothing", () => {
  const kept = nothing();
  const { records } = recordsInMemory(kept, endless());
  const quotas = createQuotas({ records, now: () => "2026-12-30T08:00:00.000Z" });
  const quota = { failedAt: "2026-12-30T09:00:00.000Z", until: "2026-12-30T12:00:00.000Z" };
  kept.quotas.set(modelKey(profile), quota);
  expect(quotas.delay([profile])).toMatchObject({ until: "2026-12-30T11:00:00.000Z" });
  expect(kept.quotas.get(modelKey(profile))).toBe(quota);
  // Who is going to use the model does.
  expect(quotas.until(profile)).toBe("2026-12-30T11:00:00.000Z");
  expect(kept.quotas.get(modelKey(profile))).not.toBe(quota);
});
