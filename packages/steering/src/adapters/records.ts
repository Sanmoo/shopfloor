import type { Step } from "@factory/shared/sqlite";
import { failuresTable } from "@factory/shared/work-loop";

/**
 * What is outside `tickets.document` has to be found in SQL, or to survive a damaged document.
 * `reference`: in lower case, because GitHub does not tell the case apart. `definition`: the version that `open_unit` is bound to.
 * `observation`: the number of the last one that was recorded.
 */
export const steps: readonly Step[] = [
  `${failuresTable}
   CREATE TABLE tickets (
     id TEXT PRIMARY KEY,
     document TEXT NOT NULL,
     source TEXT NOT NULL,
     reference TEXT NOT NULL,
     open_unit TEXT,
     definition TEXT,
     is_observed INTEGER NOT NULL,
     observation INTEGER NOT NULL
   ) STRICT;`,
];
