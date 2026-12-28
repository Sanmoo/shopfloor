/** The same fields of `shared/rate-limiter`: `api/` imports nothing from outside. */
export type Window = {
  readonly credential: string;
  readonly bucket: string | null;
  readonly until: string;
};
export type CredentialUsage = {
  readonly credential: string;
  readonly buckets: readonly {
    readonly bucket: string;
    readonly remaining: number;
    readonly readAt: string;
  }[];
};
export type ProviderUsage = {
  /** `counted`: with the Controller running. `remaining` lives in memory, and is lost with it. `windows-only`: with it stopped. */
  view(): Promise<
    | {
        readonly kind: "counted";
        readonly credentials: readonly CredentialUsage[];
        readonly windows: readonly Window[];
      }
    | { readonly kind: "windows-only"; readonly windows: readonly Window[] }
  >;
};
