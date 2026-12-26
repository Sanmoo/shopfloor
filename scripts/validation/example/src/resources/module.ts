import type { Database } from "../shared/sqlite/index.ts";
import type { Slots } from "./api/slots.ts";
import { createSlotStore } from "./adapters/slot-store.ts";
import { requestSlot } from "./application/request-slot.ts";

export function createResources(database: Database, limit: number): { readonly slots: Slots } {
  const store = createSlotStore(database);
  return { slots: { request: async ({ work }) => requestSlot(store, limit, work) } };
}
