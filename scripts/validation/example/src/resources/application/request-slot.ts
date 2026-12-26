import type { SlotAnswer } from "../api/slots.ts";
import { hasFreeSlot } from "../domain/slot-limit.ts";

export type SlotStore = {
  countTaken(): number;
  take(work: string): void;
};

export function requestSlot(store: SlotStore, limit: number, work: string): SlotAnswer {
  if (!hasFreeSlot(store.countTaken(), limit)) return { kind: "full" };
  store.take(work);
  return { kind: "granted" };
}
