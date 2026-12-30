import type { ChangeFile } from "../api/change-around-activity.ts";
import type { Fact } from "../api/types.ts";

/** Why an activity that is due cannot go on, and since when. */
export type Delay = { readonly reason: Fact; readonly since: string };

/** One preparation of an image, as Resources names it. */
export type ImagePreparation = { readonly image: string; readonly preparation: number };

export type Provided = { readonly need: string; readonly allocation: string };

export type EnvironmentEvent =
  | { readonly kind: "environment-needed"; readonly at: string; readonly need: string }
  | { readonly kind: "environment-released"; readonly at: string; readonly allocation: string };

/** The code that an attempt finds in a sandbox. `sandbox`: its resource. */
export type PreparedCode = {
  readonly attempt: number;
  readonly sandbox: string;
  readonly checkouts: readonly {
    readonly repository: string;
    readonly path: string;
    readonly commit: string;
  }[];
  readonly change: ChangeFile | null;
  /** What the agent has to know about the work that came before. */
  readonly recovery: readonly Fact[];
};

/** Where the agent of an activity finds, in a sandbox, what it was given. `path`: of its inputs. */
export type PlacedInputs = {
  readonly sandbox: string;
  readonly path: string;
  readonly skills: readonly { readonly agent: string; readonly path: string }[];
};
