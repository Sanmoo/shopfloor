/** `commit`: the 40 digits. `subject`: the first line of the message, up to 200 characters. */
export type Commit = { readonly commit: string; readonly subject: string };
/** `text` is ready to be shown to the team. `code` is one of the fixed codes of this module. */
export type Fact = { readonly code: string; readonly text: string };
