import type { Owner } from "./types.ts";

export type ResourceChanges = {
  /**
   * Something this owner waits for, or uses, changed: image, sandbox, situation. A sandbox that was being verified, and is alive again, is a change too.
   * The receiver reads what matters to it, and records what it now owes before answering.
   * Called again until answered, also after a crash. Repeating changes nothing.
   */
  changed(request: { readonly owner: Owner }): Promise<{ readonly kind: "noted" }>;
};
