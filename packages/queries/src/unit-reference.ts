import type { TicketSituation } from "@factory/steering/api/ticket-situation";
import type { UnitReference } from "./api/unit-reference.ts";

/** `read`: null when Steering did not answer. */
export const unitReferenceOver = (
  read: (ticket: string) => Promise<Awaited<ReturnType<TicketSituation["read"]>> | null>,
): UnitReference => ({
  async work({ ticket, cycle }) {
    const answer = await read(ticket);
    if (!answer) return { kind: "unavailable" };
    if (answer.kind !== "known") {
      return { kind: answer.kind === "unknown" ? "unknown-ticket" : answer.kind };
    }
    const { openUnit, cycles } = answer;
    if (cycle === null) {
      const unit = openUnit ?? cycles.at(-1)?.unit;
      return unit === undefined ? { kind: "no-work" } : { kind: "found", unit };
    }
    const named = cycles.find((one) => one.cycle === cycle);
    return named ? { kind: "found", unit: named.unit } : { kind: "unknown-cycle" };
  },
});
