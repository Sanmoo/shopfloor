import type { Fact } from "../api/types.ts";

/** Why an activity that is due cannot go on, and since when. */
export type Delay = { readonly reason: Fact; readonly since: string };

/** One preparation of an image, as Resources names it. */
export type ImagePreparation = { readonly image: string; readonly preparation: number };

export type Provided = { readonly need: string; readonly allocation: string };

export type EnvironmentEvent =
  | { readonly kind: "environment-needed"; readonly at: string; readonly need: string }
  | { readonly kind: "environment-released"; readonly at: string; readonly allocation: string };
