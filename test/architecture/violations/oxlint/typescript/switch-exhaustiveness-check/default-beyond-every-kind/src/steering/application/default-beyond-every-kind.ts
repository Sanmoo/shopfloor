import type { SlotAnswer } from "../../resources/api/slots.ts";

export function start(answer: SlotAnswer): string {
  switch (answer.kind) {
    case "granted":
      return "started";
    case "full":
      return "queued";
    default:
      return "unknown";
  }
}
