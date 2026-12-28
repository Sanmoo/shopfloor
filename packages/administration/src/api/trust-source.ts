import type { NotConfigured } from "./types.ts";

export type TrustSource = {
  /** `source`: 'owner/name' on GitHub, or the absolute path of a local Git repository, which starts with '/'.
   *  Nobody checked that it can be reached. */
  current(): Promise<
    | {
        readonly kind: "configured";
        readonly revision: number;
        readonly source: string;
        readonly branch: string;
        readonly apply: "explicit";
      }
    | NotConfigured
  >;
};
