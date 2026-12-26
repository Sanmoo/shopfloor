import { missingPieces } from "../../shared/machine-needs/index.ts";

export const isReady = (): boolean => missingPieces().length === 0;
