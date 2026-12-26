import type { SlotAnswer } from "../queries/api/overview.ts";

export const show = (answer: SlotAnswer): string => answer.kind;
