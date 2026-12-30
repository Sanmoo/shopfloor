import type { Owner } from "./types.ts";

export type ResourceChanges = {
  /**
   * Something this owner waits for, or uses, changed: image, sandbox, situation. The receiver reads what matters to it, and records what it now owes before answering.
   * Called again until answered, also after a crash. Repeating changes nothing.
   */
  changed(request: { readonly owner: Owner }): Promise<{ readonly kind: "noted" }>;
};
