import type { Level } from "../api/types.ts";

/** What the requester set last. The version only grows. */
export type LevelOrder = { readonly version: number; readonly level: Level };
export type ReserveOrder = {
  readonly version: number;
  readonly minutes: number;
  readonly costMicroUsd: number;
};

/** Of a run for which nobody set one. */
export const firstLevel: LevelOrder = { version: 0, level: "free" };

const strictness: Readonly<Record<Level, number>> = {
  free: 0,
  suspended: 1,
  interrupted: 2,
  ended: 3,
};

export const isStricter = (level: Level, current: LevelOrder): boolean =>
  strictness[level] > strictness[current.level];

/** Nothing comes after `ended`. */
export const isNewerLevel = (version: number, current: LevelOrder): boolean =>
  current.level !== "ended" && version > current.version;

export const isNewerReserve = (version: number, current: ReserveOrder | undefined): boolean =>
  version > (current?.version ?? 0);

const isWhole = (value: number) => Number.isSafeInteger(value) && value >= 0;

/** undefined: the values may be set. */
export function reserveProblem({
  minutes,
  costMicroUsd,
}: Omit<ReserveOrder, "version">): string | undefined {
  if (!isWhole(minutes)) return "os minutos não são um número inteiro, de zero para cima";
  if (!isWhole(costMicroUsd)) return "o custo não é um número inteiro, de zero para cima";
  return undefined;
}
