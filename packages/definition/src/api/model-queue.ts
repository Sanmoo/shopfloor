import type { Profile } from "./types.ts";

export type ModelQueue = {
  /**
   * The queue the agent has in the version applied now. Ask before every invocation: applying another version changes it for Works already
   * running. `id` changes only when the order or a field of a profile changes, never for a new name, comment or commit.
   * `agent-missing`: the applied version has no such agent. `nothing-applied` also when its kept copy is damaged. Local read.
   */
  current(request: { readonly agent: string }): Promise<
    | {
        readonly kind: "offered";
        readonly id: string;
        readonly profiles: readonly Profile[];
      }
    | { readonly kind: "agent-missing" }
    | { readonly kind: "nothing-applied" }
  >;
};
