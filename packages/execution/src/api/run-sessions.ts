export type RunSessions = {
  /**
   * Copies one kept session, of an activity or of a delegation, to `into`: an absolute path that does not exist, in a folder that does.
   * Checks the content before. Any other answer: nothing was written.
   */
  copy(request: { readonly session: string; readonly into: string }): Promise<
    | { readonly kind: "copied" | "file-exists" | "not-a-folder" }
    /** `reason`: of the system. A folder that does not let anyone write, or a full disk, for example. */
    | { readonly kind: "not-written"; readonly reason: string }
    | {
        readonly kind: "unavailable";
        readonly code: "session-missing" | "session-altered" | "session-unreadable";
      }
  >;
};
