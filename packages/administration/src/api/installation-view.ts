import type { Waiting } from "./types.ts";

/** How the previous run ended is only visible while stopped. `end` null: it never started. `at` null: nobody knows, as after a crash. */
export type ControllerState =
  | { readonly state: "running"; readonly since: string }
  | { readonly state: "stopping"; readonly since: string; readonly waiting: readonly Waiting[] }
  | {
      readonly state: "stopped";
      readonly end: "confirmed" | "crash" | null;
      readonly at: string | null;
    };
export type InstallationView = {
  view(): Promise<{
    readonly kind: "read";
    readonly release: string;
    readonly controller: ControllerState;
  }>;
};
