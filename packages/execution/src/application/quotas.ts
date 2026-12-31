import { type ModelOfAccount, quotaAfter, quotaNow } from "../domain/quota.ts";
import type { RunRecord, TechnicalRecords } from "./ports.ts";

export type Quotas = {
  /** Until when the model has no quota. null: it may be used. */
  until(model: ModelOfAccount): string | null;
  /** The failure that just came. */
  failed(model: ModelOfAccount, resetsAt: string | null): RunRecord;
};

export function createQuotas({
  records,
  now,
}: {
  readonly records: TechnicalRecords;
  readonly now: () => string;
}): Quotas {
  return {
    until(model) {
      const kept = records.quota(model);
      if (!kept) return null;
      const quota = quotaNow(kept, now());
      if (quota !== kept) records.keepQuota(model, quota);
      return quota.until > now() ? quota.until : null;
    },
    failed: ({ provider, credential, model }, resetsAt) => ({
      kind: "quota",
      provider,
      credential,
      model,
      ...quotaAfter(now(), resetsAt),
    }),
  };
}
