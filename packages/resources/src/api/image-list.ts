import type { ImagePreparation, Refusal } from "./types.ts";

export type ImageList = {
  /** Every preparation, from the first image, and of each one from the first number. The damaged images are only in `resource-failures`. */
  list(): Promise<{ readonly kind: "read"; readonly preparations: readonly PreparationView[] }>;
};
/** `object`: its name in the provider. */
export type PreparationView = ImagePreparation & {
  readonly provider: string;
  readonly object: string | null;
  /** The other names that it was saved with: each one may still be in the provider, and nobody uses it. The list goes on with what the team erases there. */
  readonly leftovers: readonly string[];
  readonly state: "under-way" | "ready" | "refused" | "absent";
  /** Only of one that is under way. */
  readonly step: "construct" | "verify" | null;
  readonly refusal: Refusal | null;
  /** The Configuration of now does not reach it: its provider is gone, or has another account. */
  readonly outOfReach: boolean;
  /** When the last sandbox of a work was created from it. */
  readonly lastUsedAt: string | null;
  /** A sandbox of it may still act, also one that only verifies it. */
  readonly inUse: boolean;
};
