import { machineNeeds, run, type Piece } from "./machine.ts";

export type { Piece };

const machine = machineNeeds(run);

/** The options of a test, or of a `describe`. With a piece missing, `skip` is `missing: <pieces, separated by a comma and a space>`. */
export const needs: (...pieces: readonly Piece[]) => { skip?: string } = machine.needs;

/** Runs every probe. The Actions machine calls it at the end of its preparation, and fails if the list is not empty. */
export const missingPieces: () => readonly Piece[] = machine.missingPieces;
