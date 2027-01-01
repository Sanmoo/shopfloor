/** `id` is '<epoch>-<UUID>', made by the CLI. */
export type Command = { readonly id: string; readonly author: string };
export type NotApplied = { readonly kind: "conflict" } | { readonly kind: "stale-epoch" };
