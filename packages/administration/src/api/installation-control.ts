import type { Command, NotApplied, Waiting } from "./types.ts";

export type InstallationControl = {
  /** `stopping`: the stop began, or had already begun. It does not promise that it will end. `not-running`: there is no Controller to stop. */
  stop(request: {
    readonly command: Command;
  }): Promise<{ readonly kind: "stopping" } | { readonly kind: "not-running" } | NotApplied>;
  /** `closed`: the mark is on the disk, and no Controller starts with these records. `pending`: nothing changed, and `waiting` says what is missing. */
  closeRecords(request: {
    readonly command: Command;
  }): Promise<
    | { readonly kind: "closed"; readonly unpublished: readonly string[] }
    | { readonly kind: "pending"; readonly waiting: readonly Waiting[] }
    | { readonly kind: "controller-running" }
    | NotApplied
  >;
  /** `reopened`: the Release that owns the records starts again. Only while `records/` is in its place. */
  reopenRecords(request: {
    readonly command: Command;
  }): Promise<{ readonly kind: "reopened" } | { readonly kind: "controller-running" } | NotApplied>;
};
