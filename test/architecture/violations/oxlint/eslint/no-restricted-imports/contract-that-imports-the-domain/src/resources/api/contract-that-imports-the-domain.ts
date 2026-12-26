import type { hasFreeSlot } from "../domain/slot.ts";

export type FreeSlot = ReturnType<typeof hasFreeSlot>;
