import type { Fact, Integration } from "./types.ts";

export type ReadinessSituation = {
  /** From the records. For an ended unit, `state` is the one of the last reading: no cycle reads it any more. */
  read(request: {
    readonly unit: string;
  }): Promise<
    { readonly kind: "unknown-unit" | "unreadable" } | ({ readonly kind: "known" } & KnownReadiness)
  >;
};
export type KnownReadiness = {
  readonly state: "none" | "open" | "closed" | "integrated";
  readonly integration: Integration;
  /** `waiting`: a write is due or without answer. `blocked`: the Factory does not write it again by itself. */
  readonly comment: {
    readonly state: "none" | "current" | "waiting" | "blocked";
    readonly cause: Fact | null;
  };
};
