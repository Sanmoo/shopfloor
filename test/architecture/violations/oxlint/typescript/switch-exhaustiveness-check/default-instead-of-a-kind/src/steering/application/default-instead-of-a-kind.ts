import type { SlotAnswer } from "../../resources/api/slots.ts";

export function start(answer: SlotAnswer): string {
  switch (answer.kind) {
    case "granted":
      return "started";
    default:
      return "queued";
  }
}
