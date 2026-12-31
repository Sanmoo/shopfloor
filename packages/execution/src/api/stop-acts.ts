import type { Final, StopCode, Withheld } from "./types.ts";

/** `act` is made by the requester and kept before asking. The same act again gives the recorded answer. Resolving a stop starts nothing by itself. */
export type ActOn = { readonly run: string; readonly stop: string; readonly act: string };
/** `remaining`: the causes the stop still has. Empty: it is resolved. `not-applicable`: the stop has no cause that this act resolves. */
export type ActAnswer =
  | { readonly kind: "done"; readonly remaining: readonly StopCode[] }
  | { readonly kind: "already-resolved" | "not-applicable" | "conflict" }
  | Final;

export type StopActs = {
  /** One more attempt, without more time or money. */
  grantAttempt(request: ActOn): Promise<ActAnswer | Withheld>;
  /** On `not-preserved` it is taken also while the Installation stops, and the cause stays in `remaining` until the work is safe. */
  checkAgain(request: ActOn): Promise<ActAnswer | Withheld>;
  /** `no-balance`: the stop stays. `lacking` says which limits are still used up. */
  proceed(request: ActOn): Promise<
    | ActAnswer
    | Withheld
    | {
        readonly kind: "no-balance";
        readonly lacking: readonly (
          | "occurrence-time"
          | "occurrence-cost"
          | "reserve-time"
          | "reserve-cost"
        )[];
      }
  >;
  /** The new total limit of the occurrence, up or down. Changes the balance and resolves nothing. `value`: whole minutes, or micro-dollars; above zero. */
  setLimit(
    request: ActOn & { readonly limit: "minutes" | "cost"; readonly value: number },
  ): Promise<ActAnswer | Withheld | { readonly kind: "invalid"; readonly reason: string }>;
  restartQueue(request: ActOn): Promise<ActAnswer | Withheld>;
  /** Only after the requester recorded the discard that the team authorized. Taken also while the Installation stops: without it, the sandbox would never be left. */
  continueFromSafePoint(request: ActOn): Promise<ActAnswer>;
};
