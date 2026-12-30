import type { ImagePreparation, Owner } from "../api/types.ts";
import type { Informed } from "./informed.ts";
import type { Waiting } from "./reason.ts";

/** What each auxiliary instance is for. */
export type Step = "construct" | "verify";
/** Under whose slot the steps run. */
export type Sponsor = { readonly owner: Owner; readonly slot: string };
export type Account = { readonly project: string; readonly region: string };

export type Preparation = {
  readonly number: number;
  /** Where what it produces is. */
  readonly account: Account;
  /** `absent`: a direct reading did not find what it had produced. */
  readonly state: "under-way" | "ready" | "absent";
  /** The last one, when it is not under way. */
  readonly step: Step;
  readonly sponsor: Sponsor;
  /** The resource where the step runs. Null: it is still to be registered. The resource that nobody names here ends by itself. */
  readonly auxiliary: string | null;
  /** The auxiliary before that one. Until its end is known no other is registered: two would construct at the same time. */
  readonly before: string | null;
  /** When the script was sent. From then on the files of the Declaration are inside, and are not needed again. */
  readonly constructingSince: string | null;
  /** The name of what the construction was saved as, from before it was sent. */
  readonly object: string | null;
  /** Every name that was sent and that nobody refused. */
  readonly objects: readonly string[];
  /** What an instance is created from, once the object is usable. */
  readonly snapshot: string | null;
  readonly waiting: Waiting | null;
};

/** What the Factory keeps prepared of one recipe, in one provider. */
export type Image = {
  readonly provider: string;
  readonly recipe: string;
  /** The one in force: the one with the highest number. */
  readonly preparation: Preparation;
  /** The ones before it, whose objects may still be in the provider. */
  readonly former: readonly Preparation[];
  /** The last fact that each one confirmed. */
  readonly told: Readonly<Record<Informed, string>>;
};

/** What a sandbox of that preparation is created from. null: it is not the one in force, is not ready, or is in another provider. */
export function snapshotOf(
  image: Image | undefined,
  { preparation: number }: ImagePreparation,
  provider: string,
): string | null {
  if (image?.provider !== provider) return null;
  const { preparation } = image;
  return preparation.number === number && preparation.state === "ready"
    ? preparation.snapshot
    : null;
}

/** What an auxiliary instance is created from. null: its step does not need it any more. */
export function sourceOf(
  image: Image | undefined,
  auxiliary: string,
): "construction" | { readonly snapshot: string } | null {
  if (image?.preparation.auxiliary !== auxiliary) return null;
  const { snapshot } = image.preparation;
  return snapshot === null ? "construction" : { snapshot };
}
