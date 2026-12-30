import type { Image } from "../domain/image.ts";
import type { Waiting } from "../domain/reason.ts";
import type { Reached, Unreached } from "./resource-work.ts";

export type ReadObject = (image: Image) => Promise<
  | { readonly kind: "usable"; readonly snapshot: string }
  /** `windowMinutes`: for how long after it was saved this proves nothing. */
  | { readonly kind: "not-yet" | "absent"; readonly windowMinutes: number }
  /** The reading concluded nothing. */
  | { readonly kind: "unread"; readonly waiting: Waiting }
>;

/** One reading of what the construction was saved as, in the account where it was saved. */
export const createReadObject =
  (
    reachAccount: (placed: {
      readonly provider: string;
      readonly creation: Image["preparation"]["account"];
    }) => Promise<Reached | Unreached>,
  ): ReadObject =>
  async ({ provider: name, preparation }) => {
    const reached = await reachAccount({ provider: name, creation: preparation.account });
    if (typeof reached === "string") return { kind: "unread", waiting: reached };
    const { provider, access } = reached;
    const seen = await provider.readObject(access, preparation.object!);
    if (seen.kind === "usable") return seen;
    const { propagationMinutes: windowMinutes } = provider;
    if (seen.kind === "not-yet") return { kind: seen.kind, windowMinutes };
    // To a key that stopped seeing the account, everything is absent.
    const isProved = seen.kind === "absent" && (await provider.account(access)) === "reached";
    return isProved
      ? { kind: "absent", windowMinutes }
      : { kind: "unread", waiting: "provider-silent" };
  };
