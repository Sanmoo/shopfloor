/** `text` is ready to be shown. `code` is for a program. */
export type Fact = { readonly code: string; readonly text: string };

export type Value =
  | null
  | boolean
  | number
  | string
  | readonly Value[]
  | { readonly [name: string]: Value };
