import { readFileSync } from "node:fs";

export const readImage = (path: string): string => readFileSync(path, "utf8");
