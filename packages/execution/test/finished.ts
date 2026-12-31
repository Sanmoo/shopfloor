import type { Final } from "../src/api/types.ts";
import { finish } from "../src/domain/finishing.ts";
import type { Run } from "../src/domain/run.ts";

/** The run is over, as its last operation records it. */
export const finished = (run: Run, outcome: Final["outcome"]): Run =>
  finish(
    { ...run, end: { position: "3", outcome: "complete", show: [] } },
    outcome,
    "2026-12-30T10:00:00.000Z",
  );
