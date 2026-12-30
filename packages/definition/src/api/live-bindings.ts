import type { DefinitionVersion } from "./types.ts";

export type LiveBindings = {
  /**
   * The versions bound to units not yet ended, waiting or stopped ones included. `uses` names them for messages. `revision` changes with
   * every binding written, in the same transaction, and never when a unit ends. Local read: allowed inside a mutex.
   */
  current(): Promise<{
    readonly kind: "read";
    readonly revision: string;
    readonly bindings: readonly {
      readonly version: DefinitionVersion;
      readonly uses: readonly string[];
    }[];
  }>;
};
