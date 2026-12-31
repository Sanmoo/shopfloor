import type { ActivityRef, Fact, NativeDetails, ShownItem } from "./types.ts";

export type PublishActivity = {
  /**
   * Records the request and answers the state at once: never waits for the provider. Identity: the activity and `request`. An attempt sends
   * each effect at most once; `request` grows with checkAgain and sends nothing by itself.
   */
  request(
    request: ActivityRef & {
      readonly request: number;
      readonly version: string | null;
      readonly title: string | null;
      readonly body: string | null;
      readonly show: readonly ShownItem[];
    },
  ): Promise<PublishAnswer>;
  /** `unknown`: no request of that attempt ever arrived. */
  state(request: ActivityRef): Promise<PublishAnswer | { readonly kind: "unknown" }>;
};

/** `number` grows with each change of the answer of an activity, and with each new `request` too, also of another attempt: an older one never replaces a newer one. */
export type PublishAnswer = { readonly number: number } & (
  | { readonly kind: "under-way" }
  /** An effect may have happened: it is still being checked. */
  | { readonly kind: "uncertain" }
  /** The same, and the checks are used up. */
  | {
      readonly kind: "unresolved";
      readonly fact: Fact;
      readonly details: NativeDetails | null;
    }
  | {
      readonly kind: "done";
      readonly branch: string;
      readonly tip: string;
      readonly pullRequest: { readonly number: number; readonly url: string };
    }
  /** Nothing was sent, and something must be fixed first. */
  | { readonly kind: "held"; readonly fact: Fact; readonly details: NativeDetails | null }
  /** It needs a new sending, so a new attempt. */
  | { readonly kind: "refused"; readonly fact: Fact; readonly details: NativeDetails | null }
  /** Proven: it may be tried again. */
  | { readonly kind: "no-effect"; readonly fact: Fact; readonly details: NativeDetails | null }
);
