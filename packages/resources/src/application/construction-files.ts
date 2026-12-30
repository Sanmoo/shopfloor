import type { FactoryPart, SoundFile } from "../domain/recipe.ts";

/** What the Release brings to construct and to verify an image. Throws if it is not there: the Release is broken. */
export type ConstructionFiles = {
  factoryPart(): Promise<Omit<FactoryPart, "type">>;
  /** Writes in `path` a tar with everything that the construction sees: the Declaration, and what the Factory adds. */
  pack(files: readonly SoundFile[], path: string): Promise<void>;
  /** The items of the environment contract that a report has to have. */
  contract(): Promise<readonly string[]>;
};
