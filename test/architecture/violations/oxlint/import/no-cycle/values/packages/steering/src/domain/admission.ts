import { limit } from "./limit.ts";

export const first = 1;
export const isAdmissible = (taken: number): boolean => taken < limit;
