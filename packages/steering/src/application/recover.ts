import type { Contents, TicketRepository } from "./ports.ts";

/** What a fall left behind. */
export const createRecover =
  ({ tickets, contents }: { readonly tickets: TicketRepository; readonly contents: Contents }) =>
  async (): Promise<void> => {
    const mentioned = tickets.mentioned();
    // A damaged record may mention any of them: nothing is removed until somebody recovers it.
    if (mentioned !== null) await contents.keepOnly(mentioned);
  };
