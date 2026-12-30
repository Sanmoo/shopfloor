import type { Owner } from "./types.ts";

export type AccessGrants = {
  /**
   * What one agent process may use. The caller makes `id`, and records it before. A process has one or more, all ended together. All the items or none.
   * `granted` gives the path of each private file or folder, never a value; only the process reads it. The same `id` again gives the same paths until it ends.
   * `next-profile` and `impeded` are not kept: nothing was granted, and asking again checks everything again.
   * `next-profile`: only the credential of the model failed, in a way that another profile may solve. `impeded`: another profile would not help.
   */
  grant(request: {
    readonly id: string;
    readonly owner: Owner;
    readonly items: readonly GrantItem[];
    readonly restrictions: readonly (readonly string[])[];
  }): Promise<
    | { readonly kind: "granted"; readonly paths: Readonly<Record<string, string>> }
    | { readonly kind: "next-profile"; readonly refusals: readonly GrantRefusal[] }
    | { readonly kind: "impeded"; readonly refusals: readonly GrantRefusal[] }
    | { readonly kind: "ended" }
    | { readonly kind: "conflict" }
  >;
  /** The process ended, proved by the caller. An unknown `id` is kept as ended. */
  end(request: { readonly id: string }): Promise<{ readonly kind: "ended" }>;
};
/**
 * `name` identifies the item in the answer: a request that repeats one throws. `destination`: the provider of the model or the name of the MCP server, as in the Definition.
 * `reference` null, only with `mcp`: a server without a credential. Nothing is read, and `paths` does not have it; only its destination is checked.
 */
export type GrantItem = {
  readonly name: string;
  readonly purpose: "model" | "mcp";
  readonly reference: string | null;
  readonly destination: string;
};
/** `text` never repeats a malformed reference: somebody may have written the credential itself there. */
export type GrantRefusal = {
  readonly name: string;
  readonly cause: "malformed" | "reserved" | "destination-forbidden" | "not-provisioned";
  readonly text: string;
};
