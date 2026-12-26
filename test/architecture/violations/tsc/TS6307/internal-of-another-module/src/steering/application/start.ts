import { hasFreeSlot } from "../../resources/domain/slot.ts";

export const canStart = (taken: number): boolean => hasFreeSlot(taken, 1);
