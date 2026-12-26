import type { SlotAnswer } from "../../resources/api/slots.ts";

export const isAdmitted = (answer: SlotAnswer): boolean => answer.kind === "granted";
