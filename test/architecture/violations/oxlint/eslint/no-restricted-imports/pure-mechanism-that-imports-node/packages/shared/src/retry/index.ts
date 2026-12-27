import { randomInt } from "node:crypto";

export const pause = (): number => randomInt(1000);
