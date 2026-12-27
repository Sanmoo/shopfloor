import { hasFreeSlot } from "@factory/resources/domain/slot";

export const canStart = (taken: number): boolean => hasFreeSlot(taken, 1);
