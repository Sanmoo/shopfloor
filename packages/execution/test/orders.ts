import { createRunOrders } from "../src/application/run-orders.ts";

export const orderedAt = "2026-12-30T10:05:00.000Z";

/** The orders over these records, without any agent in memory. */
export const ordersOver = (
  stores: Omit<Parameters<typeof createRunOrders>[0], "supervisors" | "now" | "wake">,
): ReturnType<typeof createRunOrders> =>
  createRunOrders({
    ...stores,
    supervisors: new Map(),
    now: () => orderedAt,
    wake: () => undefined,
  });
