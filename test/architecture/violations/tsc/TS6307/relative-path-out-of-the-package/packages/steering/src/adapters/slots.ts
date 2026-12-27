import { hasFreeSlot } from "../../../resources/src/domain/slot.ts";

export const canStart = (taken: number): boolean => hasFreeSlot(taken, 1);
