import { controlledClock } from "@factory/shared/controlled-clock";
import { memoryDatabase } from "@factory/shared/sqlite";
import { expect, test, type TestContext } from "vitest";
import { cycleIn, steps, ticketsIn } from "../../src/adapters/records.ts";
import { type Cycle, noCycle } from "../../src/domain/cycle.ts";
import type { Source } from "../../src/domain/source.ts";
import { admitted } from "../../src/domain/ticket/entry.ts";
import { newTicket, unitEnded } from "../../src/domain/ticket/ticket.ts";
import { openUnit } from "../open-unit.ts";

// The tables are the ones that refuse: no value that the module writes breaks only one of them.
function databaseFor(t: TestContext) {
  const memory = memoryDatabase(steps);
  const database = memory.open();
  t.onTestFinished(() => {
    database.close();
    memory.discard();
  });
  return {
    database,
    /** From now on, nobody may write in it. */
    refuse: (table: string, act: "INSERT" | "UPDATE") =>
      database.transaction((db) =>
        db.run(
          `CREATE TRIGGER full BEFORE ${act} ON ${table} BEGIN SELECT RAISE(ABORT, 'full'); END`,
        ),
      ),
    accept: () => database.transaction((db) => db.run("DROP TRIGGER full")),
  };
}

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

test.for(["cycle", "sources"])(
  "a cycle and its sources are recorded together: nothing changes when the table of the %s refuses",
  (table, t) => {
    const { database, refuse, accept } = databaseFor(t);
    const records = cycleIn(database);
    records.saveCycle(first, [source]);
    refuse(table, "INSERT");
    expect(() => records.saveCycle(second, [{ ...source, name: "another" }])).toThrow("full");
    expect([records.cycle(), records.sources()]).toEqual([first, [source]]);

    accept();
    records.saveCycle(second, []);
    expect([records.cycle(), records.sources()]).toEqual([second, []]);
  },
);

test.for([
  ["tickets", "UPDATE"],
  ["counters", "UPDATE"],
  ["identities", "INSERT"],
] as const)(
  "a unit opens together with the new revision of the bindings: nothing changes when the table of the %s refuses",
  ([table, act], t) => {
    const { database, refuse, accept } = databaseFor(t);
    const now = "2026-12-26T10:00:00.000Z";
    const tickets = ticketsIn(database, controlledClock(now));
    const observation = { kind: "observed", sentAt: now, item: { kind: "gone" } } as const;
    const page = {
      reference: "acme/a#41",
      title: "",
      url: "",
      editedAt: null,
      foreignPullRequest: null,
    };
    const identity = { source: 1, node: "I", number: 41, createdAt: now };
    tickets.create("41", newTicket(identity, { observation, page }, null));
    const { binding, request } = openUnit("any");
    const admission = { observation, page, binding, request, readTo: null };
    const admit = () =>
      tickets.admit("41", (ticket, drawn) => admitted(ticket, admission, drawn, now));
    const drawn = () => database.read.all("SELECT * FROM identities");
    refuse(table, act);
    expect(admit).toThrow("full");
    expect([tickets.openUnits(), tickets.bindings(), drawn()]).toEqual([[], 0, []]);

    accept();
    admit();
    expect(tickets.openUnits()).toEqual([
      { use: "acme/a#41 (w1)", definition: binding.definition, binding },
    ]);
    expect(tickets.bindings()).toBe(1);
    // Nothing else that happens to the ticket is a new binding.
    tickets.update("41", unitEnded);
    expect([tickets.openUnits(), tickets.bindings()]).toEqual([[], 1]);
    admit();
    expect(tickets.openUnits()).toMatchObject([{ use: "acme/a#41 (w2)" }]);
    expect(tickets.bindings()).toBe(2);
  },
);
