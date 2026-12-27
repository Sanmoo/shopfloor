import type { SlotAnswer } from "@factory/resources/api/slots";

export const isAdmitted = (answer: SlotAnswer): boolean => answer.kind === "granted";
