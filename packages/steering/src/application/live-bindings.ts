import type { LiveBindings } from "@factory/definition/api/live-bindings";
import type { TicketRepository } from "./ports.ts";

/** Which versions of the Definition the open units still use. */
export const createLiveBindings = (
  tickets: Pick<TicketRepository, "bindings" | "openUnits">,
): LiveBindings => ({
  async current() {
    const units = Map.groupBy(tickets.openUnits(), ({ definition }) => definition);
    return {
      kind: "read",
      revision: String(tickets.bindings()),
      bindings: [...units].map(([version, all]) => ({ version, uses: all.map(({ use }) => use) })),
    };
  },
});
