import type { Fact } from "../api/types.ts";
import { quotaDelay } from "../domain/delays.ts";
import { accountOf, type ModelOfAccount, quotaAfter, quotaNow } from "../domain/quota.ts";
import type { RunRecord, TechnicalRecords } from "./ports.ts";

export type Quotas = {
  /** Until when the model has no quota. null: it may be used. */
  until(model: ModelOfAccount): string | null;
  /** Why nobody can go on with these models, and until when: of the first one to have quota again. null: one of them may already be used. */
  delay(
    models: readonly ModelOfAccount[],
  ): { readonly reason: Fact; readonly until: string } | null;
  /** The failure that just came. */
  failed(model: ModelOfAccount, resetsAt: string | null): RunRecord;
  /** It may be tried now, whatever its last failure said. */
  forgotten(model: ModelOfAccount): RunRecord;
};

export function createQuotas({
  records,
  now,
}: {
  readonly records: TechnicalRecords;
  readonly now: () => string;
}): Quotas {
  function until(model: ModelOfAccount): string | null {
    const kept = records.quota(model);
    if (!kept) return null;
    const quota = quotaNow(kept, now());
    if (quota !== kept) records.keepQuota(model, quota);
    return quota.until > now() ? quota.until : null;
  }
  return {
    until,
    delay(models) {
      const known = models.flatMap((each) => {
        const instant = until(each);
        return instant === null ? [] : [{ model: each.model, until: instant }];
      });
      if (known.length < models.length) return null;
      const first = known.reduce((one, other) => (other.until < one.until ? other : one));
      return { reason: quotaDelay(first.model, first.until), until: first.until };
    },
    failed: (model, resetsAt) => ({
      kind: "quota",
      ...accountOf(model),
      ...quotaAfter(now(), resetsAt),
    }),
    forgotten: (model) => ({
      kind: "quota",
      ...accountOf(model),
      failedAt: now(),
      until: now(),
    }),
  };
}
