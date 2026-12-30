/** `text` is ready to be shown. `code` is for a program. */
export type Fact = { readonly code: string; readonly text: string };

export type Level = "free" | "suspended" | "interrupted" | "ended";

/** The operating condition does not let the act in now. Nothing was recorded: ask again later. */
export type Withheld = { readonly kind: "withheld" };

export type Value =
  | null
  | boolean
  | number
  | string
  | readonly Value[]
  | { readonly [name: string]: Value };
