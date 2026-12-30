export type SandboxPreservation = {
  /** Only when the progress is safe, there was none, or its loss is recorded by the caller. */
  release(request: { readonly resource: string }): Promise<{ readonly kind: "released" }>;
  /** One open at a time in a sandbox. Repeating the same `episode` changes nothing. The caller opens and closes in order, so `another-open` is a defect of the caller. */
  openEpisode(request: {
    readonly resource: string;
    readonly episode: string;
  }): Promise<{ readonly kind: "opened" } | { readonly kind: "another-open" }>;
  closeEpisode(request: {
    readonly resource: string;
    readonly episode: string;
  }): Promise<{ readonly kind: "closed" }>;
};
