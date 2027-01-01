/** `id` is '<epoch>-<UUID>', made by the CLI. */
export type Command = { readonly id: string; readonly author: string };
export type NotApplied = { readonly kind: "conflict" } | { readonly kind: "stale-epoch" };
/** `text` is ready to be shown. `code` is for a program. */
export type Fact = { readonly code: string; readonly text: string };
/** `id` is 'github:<number of the repository>:<number that identifies the issue>'. It never changes; `reference` ('acme/app#41') may. */
export type TicketRef = {
  readonly id: string;
  readonly reference: string;
  readonly title: string;
  readonly url: string;
};
/** Who has to act: the people of the ticket, of the repository on GitHub, of the Installation, or nobody. */
export type Who = "ticket" | "repository" | "installation" | "nobody";
/** An open notice. `notice` ('a1') is null when no command mentions it. */
export type OpenNotice = {
  readonly notice: string | null;
  readonly code: string;
  readonly title: string;
  readonly who: Who;
  readonly openedAt: string;
  /** The whole lines it accepts now, ready to copy: `factory ticket 'acme/app#41' a1 resume minutes <n>`. Never `cancel`, which is of the Work. */
  readonly acts: readonly string[];
};
