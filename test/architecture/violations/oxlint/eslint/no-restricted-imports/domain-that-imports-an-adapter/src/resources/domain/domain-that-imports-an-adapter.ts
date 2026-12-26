import { taken } from "../adapters/slot-store.ts";

export const free = (limit: number): number => limit - taken;
