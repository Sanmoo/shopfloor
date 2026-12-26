import type { Slots } from "../../resources/api/slots.ts";
import { isAdmissible } from "../domain/admission.ts";

export type Ticket = { readonly id: string; readonly labels: readonly string[] };

export async function admitTicket(
  slots: Slots,
  ticket: Ticket,
): Promise<"started" | "queued" | "ignored"> {
  if (!isAdmissible(ticket.labels)) return "ignored";
  const answer = await slots.request({ work: ticket.id });
  switch (answer.kind) {
    case "granted":
      return "started";
    case "full":
      return "queued";
  }
}
