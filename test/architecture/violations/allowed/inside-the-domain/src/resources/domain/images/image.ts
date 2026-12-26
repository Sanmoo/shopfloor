import type { SlotAnswer } from "../../api/slots.ts";

export const isGranted = (answer: SlotAnswer): boolean => answer.kind === "granted";
