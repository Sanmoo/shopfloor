import type { Command, NotApplied } from "./types.ts";

export type InstallationControl = {
  /** `stopping`: the stop began, or had already begun. It does not promise that it will end. `not-running`: there is no Controller to stop. */
  stop(request: {
    readonly command: Command;
  }): Promise<{ readonly kind: "stopping" } | { readonly kind: "not-running" } | NotApplied>;
};
