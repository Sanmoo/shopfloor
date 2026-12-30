import type { ImagePreparation } from "../api/types.ts";

/** What the Factory keeps prepared of one environment, in one provider. */
export type Image = {
  readonly provider: string;
  /** The one in force: the one with the highest number. `snapshot`: what a sandbox is created from. null: it is not ready. */
  readonly preparation: { readonly number: number; readonly snapshot: string | null };
};

/** What a sandbox of that preparation is created from. null: it is not the one in force, is not ready, or is in another provider. */
export function snapshotOf(
  image: Image | undefined,
  { preparation }: ImagePreparation,
  provider: string,
): string | null {
  if (image?.provider !== provider || image.preparation.number !== preparation) return null;
  return image.preparation.snapshot;
}
