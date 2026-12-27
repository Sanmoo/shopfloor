import type { SlotAnswer } from "@factory/resources/api/slots";

export function start(answer: SlotAnswer): string {
  switch (answer.kind) {
    case "granted":
      return "started";
    default:
      return "queued";
  }
}
