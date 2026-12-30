import type { DefinitionVersion } from "./types.ts";

export type DefinitionStatus = {
  /** For showing only, never for deciding. Local read. `intact`: every file of the kept copy was read now, and is the one that was kept.
   *  `commit`: the 40 digits, for the line that repairs the copy. */
  status(): Promise<{
    readonly kind: "read";
    readonly applied: {
      readonly version: DefinitionVersion;
      readonly commit: string;
      readonly appliedAt: string;
      readonly author: string;
      readonly intact: boolean;
    } | null;
    /** The last time the source was read. `source`: its repository, as in the Configuration. `lastReadAt`: the last time it worked. */
    readonly source: {
      readonly source: string;
      readonly triedAt: string;
      readonly commit: string | null;
      readonly problem: string | null;
      readonly lastReadAt: string | null;
    } | null;
  }>;
  /** Applications, newest first, at most `limit`. `previous`: null in the first one. */
  history(request: { readonly limit: number }): Promise<{
    readonly kind: "read";
    readonly entries: readonly {
      readonly number: number;
      readonly version: DefinitionVersion;
      readonly previous: DefinitionVersion | null;
      readonly configurationRevision: number;
      readonly author: string;
      readonly recordedAt: string;
    }[];
  }>;
};
