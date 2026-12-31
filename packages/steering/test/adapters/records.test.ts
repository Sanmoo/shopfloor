import { memoryDatabase } from "@factory/shared/sqlite";
import { expect, test } from "vitest";
import { cycleIn, steps } from "../../src/adapters/records.ts";
import { type Cycle, noCycle } from "../../src/domain/cycle.ts";
import type { Source } from "../../src/domain/source.ts";

const source: Source = {
  name: "a-issues",
  declared: "acme/a",
  label: "ready-for-agent",
  found: null,
  isToFind: true,
  trouble: null,
};
const first: Cycle = { ...noCycle, startedAt: "2026-12-26T10:00:00.000Z" };
const second: Cycle = { ...noCycle, startedAt: "2026-12-26T10:01:00.000Z" };

// The tables are the ones that refuse: no value that the module writes breaks only one of them.
test.for(["cycle", "sources"])(
  "a cycle and its sources are recorded together: nothing changes when the table of the %s refuses",
  (table, { onTestFinished }) => {
    const memory = memoryDatabase(steps);
    const database = memory.open();
    onTestFinished(() => {
      database.close();
      memory.discard();
    });
    const records = cycleIn(database);
    records.saveCycle(first, [source]);
    database.transaction((db) =>
      db.run(
        `CREATE TRIGGER full BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT, 'full'); END`,
      ),
    );
    expect(() => records.saveCycle(second, [{ ...source, name: "another" }])).toThrow("full");
    expect([records.cycle(), records.sources()]).toEqual([first, [source]]);

    database.transaction((db) => db.run("DROP TRIGGER full"));
    records.saveCycle(second, []);
    expect([records.cycle(), records.sources()]).toEqual([second, []]);
  },
);
