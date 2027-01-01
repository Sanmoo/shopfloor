import type { Command, NotApplied } from "./types.ts";

export type TicketCommands = {
  /**
   * One command of the team: `a1 resume minutes 60`. `ticket`: 'acme/app#41', or its URL.
   * Waits up to 20 seconds for the result. `pending`: it is recorded and goes on; ticket-situation shows the result.
   * The same `command.id` never repeats an effect, and answers the result the command has now.
   * `text`: ready to be shown. `next`: the whole line that goes on from a refusal, or null.
   * `malformed`: nothing was recorded, so the same `command.id` still serves; `forms` has, for each form this Release accepts, the whole line and, after ' — ', what it does.
   * `unreadable`: the record of the ticket is damaged. Nothing was recorded.
   * `not-now`: the Installation is stopping and does not take this act now. Nothing was recorded.
   */
  give(request: {
    readonly command: Command;
    readonly ticket: string;
    readonly text: string;
  }): Promise<
    | { readonly kind: "accepted"; readonly text: string }
    | {
        readonly kind: "refused";
        readonly code: string;
        readonly text: string;
        readonly next: string | null;
      }
    | { readonly kind: "pending"; readonly text: string }
    | { readonly kind: "malformed"; readonly forms: readonly string[] }
    | { readonly kind: "unknown-ticket" }
    | { readonly kind: "unreadable" }
    | { readonly kind: "not-now" }
    | NotApplied
  >;
};
