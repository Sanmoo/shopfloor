import { isDeepStrictEqual } from "node:util";

export const isSame = (one: object, other: object): boolean => isDeepStrictEqual(one, other);
