import type { Owner, Reason } from "./types.ts";

export type OwnerResources = {
  /** Also the auxiliary ones, and the ones that are over. Throws when one of them has a damaged record, which is in `resource-failures`. */
  read(request: {
    readonly owner: Owner;
  }): Promise<{ readonly kind: "read"; readonly resources: readonly ResourceView[] }>;
};
export type ResourceView = {
  readonly resource: string;
  readonly provider: string;
  /** `ended`: it stopped, and the provider still showed it. */
  readonly state: "requested" | "active" | "ending" | "ended" | "not-created" | "absent";
  readonly openProtections: readonly ("use" | "preservation")[];
  /** What is missing now. */
  readonly waiting: readonly Reason[];
};
