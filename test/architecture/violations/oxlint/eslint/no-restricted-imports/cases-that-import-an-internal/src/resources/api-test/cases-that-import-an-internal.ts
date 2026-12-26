import { hasFreeSlot } from "../domain/slot.ts";

export const free = hasFreeSlot(0, 1);
