import type { Integration } from "./types.ts";

export type PullRequestIntegration = {
  /**
   * Up to 100 units, ended or not. An outcome already determined comes from the records. Every other pull request is read in the provider now:
   * `open` and `closed` never come from an older reading. A pull request found merged here also causes the event of observed-integration.
   */
  read(request: { readonly units: readonly string[] }): Promise<{
    readonly kind: "read";
    readonly units: readonly { readonly unit: string; readonly integration: Integration }[];
  }>;
};
