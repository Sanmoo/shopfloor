import { controlledClock } from "@factory/shared/controlled-clock";
import { memoryDatabase } from "@factory/shared/sqlite";
import { failures } from "@factory/shared/work-loop";
import { describe, expect, test, type TestContext } from "vitest";
import { cycleIn, steps, ticketsIn } from "../../src/adapters/records.ts";
import type { Errand } from "../../src/domain/commands/given.ts";
import { type Cycle, noCycle } from "../../src/domain/cycle.ts";
import type { Source } from "../../src/domain/source.ts";
import { answered, given } from "../../src/domain/ticket/commands.ts";
import { admitted, type Drawn } from "../../src/domain/ticket/entry.ts";
import { followed, newTicket, type Ticket, unitEnded } from "../../src/domain/ticket/ticket.ts";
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

describe("what the team gives to a ticket", () => {
  const now = "2026-12-26T10:00:00.000Z";
  const observation = { kind: "observed", sentAt: now, item: { kind: "gone" } } as const;
  const page = { title: "", url: "", editedAt: null, foreignPullRequest: null };
  const ticketAt = (number: number, reference: string) =>
    newTicket(
      { source: 1, node: `I_${number}`, number, createdAt: now },
      { observation, page: { ...page, reference } },
      null,
    );
  const { binding, request } = openUnit("any");
  const admission = { observation, page: { ...page, reference: "acme/a#41" }, binding, request };
  const entered = (ticket: Ticket, drawn: Drawn) =>
    admitted(ticket, { ...admission, readTo: null }, drawn, now);
  const asks = { kind: "read", act: { type: "interrupt" } } as const;
  const interrupt = (id: string) => ({ id, by: "ana", at: now, text: "interrupt", asks });
  const reply = { kind: "accepted", text: "one" } as const;
  const errand: Errand = {
    kind: "errand",
    notice: 1,
    since: now,
    resumes: true,
    on: null,
    tasks: [{ id: "1-x", kind: "read-request" }],
    before: null,
    hadEffect: false,
    loss: null,
    done: [],
  };

  test("a name that another repository took is of the newest ticket, or of the one that still has a unit", (t) => {
    const { database } = databaseFor(t);
    const tickets = ticketsIn(database, controlledClock(now));
    tickets.create("old", ticketAt(41, "Acme/A#41"));
    expect(tickets.named("acme/a#41")).toBe("old");
    tickets.create("new", ticketAt(41, "acme/a#41"));
    expect(tickets.named("ACME/a#41")).toBe("new");
    tickets.admit("old", entered);
    expect(tickets.named("acme/a#41")).toBe("old");
    expect(tickets.named("acme/a#4")).toBeUndefined();
  });

  test("one that nobody decided is found in the column, and what failed with it is over when somebody does", (t) => {
    const { database } = databaseFor(t);
    const tickets = ticketsIn(database, controlledClock(now));
    tickets.create("41", ticketAt(41, "acme/a#41"));
    tickets.admit("41", entered);
    tickets.update("41", followed);
    expect(tickets.owing()).toEqual([]);
    tickets.update("41", (ticket) => given(given(ticket, interrupt("1-a")), interrupt("1-b")));
    expect(tickets.owing()).toEqual(["41"]);
    database.transaction((db) =>
      db.run(
        "INSERT INTO failures (object, operation, times, first_at, next_at, message) VALUES ('ticket/41', 'decide 1-a', 1, ?, ?, 'one')",
        now,
        now,
      ),
    );
    tickets.update("41", (ticket) => ticket);
    expect(failures(database)).toHaveLength(1);
    tickets.update("41", (ticket) => answered(ticket, "1-a", reply));
    expect(failures(database)).toEqual([]);
    expect([tickets.replyTo("1-a"), tickets.replyTo("1-b")]).toEqual([reply, undefined]);
    tickets.update("41", (ticket) => answered(ticket, "1-b", "pending"));
    expect(tickets.owing()).toEqual([]);
    expect(tickets.replyTo("1-b")).toBeUndefined();
    tickets.update("41", (ticket) => answered(ticket, "1-b", reply));
    expect(tickets.find("41")).toMatchObject({ commands: [] });
  });

  test("one that others have to carry out is found in the column, and what failed with it is over when it is", (t) => {
    const { database } = databaseFor(t);
    const tickets = ticketsIn(database, controlledClock(now));
    for (const id of ["41", "42"]) {
      tickets.create(id, ticketAt(Number(id), `acme/a#${id}`));
      tickets.admit(id, entered);
      tickets.update(id, (ticket) =>
        given(given(ticket, interrupt(`1-${id}a`)), interrupt(`1-${id}b`)),
      );
    }
    expect(tickets.carrying()).toEqual([]);
    for (const id of ["41", "42"])
      tickets.update(id, (ticket) => answered(ticket, `1-${id}b`, errand));
    expect(tickets.replyTo("1-41b")).toBeUndefined();
    database.transaction((db) => {
      db.run("UPDATE tickets SET document = '!' WHERE id = '42'");
      db.run(
        "INSERT INTO failures (object, operation, times, first_at, next_at, message) VALUES ('command/1-41b', 'carry-out', 1, ?, ?, 'one')",
        now,
        now,
      );
    });
    expect(tickets.carrying()).toEqual([{ ticket: "41", command: "1-41b" }]);
    tickets.update("41", (ticket) => answered(ticket, "1-41b", reply));
    expect([tickets.carrying(), failures(database)]).toEqual([[], []]);
    expect(tickets.replyTo("1-41b")).toEqual(reply);
  });
});
