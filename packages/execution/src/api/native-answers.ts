import type { PublishAnswer } from "./publish-activity.ts";
import type { ActivityRef } from "./types.ts";

export type NativeAnswers = {
  /** The answer changed after the call. Called again until answered. An answer about a run that is final, or older than the last one, is ignored. */
  published(
    change: ActivityRef & { readonly answer: PublishAnswer },
  ): Promise<{ readonly kind: "noted" }>;
};
