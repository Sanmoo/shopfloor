import { controlledClock } from "@factory/shared/controlled-clock";
import { memoryDatabase } from "@factory/shared/sqlite";
import { failures } from "@factory/shared/work-loop";
import { expect, test, type TestContext } from "vitest";
import { steps, ticketsIn } from "../../src/adapters/records.ts";
import { worksIn } from "../../src/adapters/works.ts";
import { newTicket, unitEnded } from "../../src/domain/ticket/ticket.ts";
import { runEnded } from "../../src/domain/work/events.ts";
import { ended } from "../../src/domain/work/outcome.ts";
import {
  canceled,
  dueTo,
  interrupted,
  paid,
  registered,
  registering,
  reserved,
  runAsked,
  seeking,
} from "../../src/domain/work/work.ts";
import { openUnit } from "../open-unit.ts";
import { asked, newWork, over } from "../runs.ts";

const now = "2026-12-26T10:00:00.000Z";
const cause = { code: "one", text: "one" };

function recordsFor(t: TestContext) {
  const memory = memoryDatabase(steps);
  const database = memory.open();
  t.onTestFinished(() => {
    database.close();
    memory.discard();
  });
  const clock = controlledClock(now);
  return {
    memory,
    clock,
    database,
    works: worksIn(database, clock),
    tickets: ticketsIn(database, clock),
  };
}

test("a cycle of a ticket has one Work, also with another unit", (t) => {
  const { works } = recordsFor(t);
  works.create("u1", newWork("41"));
  expect(() => works.create("u1", newWork("42"))).toThrow("UNIQUE");
  expect(() => works.create("u2", newWork("41"))).toThrow("UNIQUE");
  works.create("u2", newWork("41", 2));
  expect(works.going()).toEqual(["u1", "u2"]);
  expect(works.find("u3")).toBeUndefined();
});

test("a record that was cut, or that lost what it had, is damaged, and is not taken for one that ended", (t) => {
  const { works, database } = recordsFor(t);
  works.create("u1", newWork("41"));
  for (const document of ["!", "{}"]) {
    database.transaction((db) => db.run("UPDATE works SET document = ?", document));
    expect(works.find("u1")).toBe("damaged");
    expect(() => works.update("u1", (work) => canceled(work, cause))).toThrow("cannot be read");
    expect(works.going()).toEqual(["u1"]);
  }
});

test("a level that Execution does not know yet is found in the column", (t) => {
  const { works, database } = recordsFor(t);
  works.create("u1", newWork("41"));
  const owes = () => database.read.one("SELECT status, owes FROM works");
  works.update("u1", (work) => runAsked(work, asked("r1")));
  expect(owes()).toEqual({ status: "active", owes: "" });
  works.update("u1", (work) => canceled(work, cause));
  expect(owes()).toEqual({ status: "ending", owes: "execution" });
});

test("who ends takes along what failed before, and nothing else", (t) => {
  const { works, tickets, database } = recordsFor(t);
  const observation = { kind: "observed", sentAt: now, item: { kind: "gone" } } as const;
  const page = {
    reference: "acme/a#41",
    title: "",
    url: "",
    editedAt: null,
    foreignPullRequest: null,
  };
  const identity = { source: 1, node: "I", number: 41, createdAt: now };
  const ticket = newTicket(identity, { observation, page }, null);
  tickets.create("41", { ...ticket, open: openUnit("u1") });
  works.create("u1", newWork("41"));
  for (const object of ["ticket/41", "work/u1", "work/u2"])
    database.transaction((db) =>
      db.run("INSERT INTO failures VALUES (?, 'plan', 1, ?, ?, 'one', 0)", object, now, now),
    );
  const failed = () => failures(database).map(({ object }) => object);

  works.update("u1", (work) => canceled(work, cause));
  tickets.update("41", (current) => ({ ...current, hadToClose: true }));
  expect(failed()).toHaveLength(3);
  works.update("u1", (work) => ended(work, now));
  expect(failed()).toEqual(["ticket/41", "work/u2"]);
  expect(works.going()).toEqual([]);
  tickets.update("41", unitEnded);
  expect(failed()).toEqual(["work/u2"]);
  // The Work of a unit that ended is not to be born again.
  expect(works.toBeBorn()).toEqual([]);
});

test("what is owed to each receiver is found after the records are opened again, also of a Work that ended", (t) => {
  const { works, memory, clock } = recordsFor(t);
  const run = asked("r1");
  works.create("u1", runAsked(newWork("41"), run));
  works.create("u2", registered(newWork("42"), "b"));
  works.create("u3", newWork("43"));
  const found = () => {
    const database = memory.open();
    const owing = worksIn(database, clock).owing();
    database.close();
    return owing;
  };
  expect(found()).toEqual([]);
  works.update("u1", (work) => canceled(work, cause));
  works.update("u2", (work) => ended(canceled(work, cause), now));
  expect(found()).toEqual([
    { unit: "u1", receivers: ["execution"] },
    { unit: "u2", receivers: ["engineering", "ticket"] },
  ]);
  works.update("u1", (work) => runEnded(work, { run: "r1", number: 1 }, over, {}));
  works.update("u2", (work) => paid(work, dueTo(work, "engineering")!));
  expect(found()).toEqual([
    { unit: "u1", receivers: ["resources", "ticket"] },
    { unit: "u2", receivers: ["execution", "ticket"] },
  ]);
});

test("who waits for a slot is found in the order of the admission, also with a damaged record", (t) => {
  const { works, database } = recordsFor(t);
  for (const [unit, sequence] of [
    ["u1", 30],
    ["u2", 4],
    ["u3", 5],
  ] as const) {
    works.create(unit, newWork(unit, 1, sequence));
    expect(works.contesting()).not.toContain(unit);
    works.update(unit, (work) => ({ ...work, seeks: "run" }));
  }
  expect(works.contesting()).toEqual(["u2", "u3", "u1"]);
  database.transaction((db) => db.run("UPDATE works SET document = '{' WHERE id = 'u3'"));
  expect(works.contesting()).toEqual(["u2", "u3", "u1"]);
});

test("the Works of a ticket, and the ones whose end waits for a reading, are found also with a damaged record", (t) => {
  const { works, database } = recordsFor(t);
  works.create("u2", registered(newWork("41", 2), "b"));
  works.create("u1", newWork("41"));
  works.create("u3", newWork("42"));
  expect(works.ofTicket("41").map(({ unit }) => unit)).toEqual(["u1", "u2"]);
  expect(works.awaitingReading()).toEqual([]);
  for (const object of ["integration/41", "integration/42"])
    database.transaction((db) =>
      db.run("INSERT INTO failures VALUES (?, 'read', 1, ?, ?, 'one', 0)", object, now, now),
    );
  works.update("u2", (work) => canceled(work, cause));
  expect(works.awaitingReading()).toEqual([{ unit: "u2", ticket: "41" }]);
  const { document } = database.read.one("SELECT document FROM works WHERE id = 'u2'")!;
  const write = (text: string) =>
    database.transaction((db) => db.run("UPDATE works SET document = ? WHERE id = 'u2'", text));
  for (const text of ["{", "{}"]) {
    write(text);
    expect(works.awaitingReading()).toHaveLength(1);
    expect(works.ofTicket("41")).toMatchObject([{ unit: "u1" }, { unit: "u2", work: "damaged" }]);
  }
  write(String(document));
  // Nobody has to read anything for it any more.
  works.update("u2", (work) => ended(work, now));
  expect(works.awaitingReading()).toEqual([]);
  expect(failures(database).map(({ object }) => object)).toEqual(["integration/42"]);
});

test("a run on its way is found until it is given up, and then what failed with it is over", (t) => {
  const { works, database } = recordsFor(t);
  const { run, allocation } = asked("r1");
  const start = { run, allocation, request: null, isRefused: false };
  works.create("u1", { ...newWork("41"), seeks: "run", start });
  expect(works.starting()).toEqual([{ unit: "u1", run }]);
  for (const object of ["start/r1", "start/r2"])
    database.transaction((db) =>
      db.run("INSERT INTO failures VALUES (?, 'advance', 1, ?, ?, 'one', 0)", object, now, now),
    );
  const failed = () => failures(database).map(({ object }) => object);
  works.update("u1", (work) => registering(work));
  expect(failed()).toHaveLength(2);
  works.update("u1", (work) => seeking(canceled(work, cause), null));
  expect([works.starting(), failed()]).toEqual([[], ["start/r2"]]);
});

test("what failed with a debt is over as soon as another one goes out first, and only with that receiver", (t) => {
  const { works, database } = recordsFor(t);
  works.create("u1", runAsked(newWork("41"), asked("r1")));
  works.update("u1", (work) => interrupted(work, now));
  const objects = ["work-debts/u1/execution", "work-debts/u1/resources", "work-debts/u2/execution"];
  for (const object of objects)
    database.transaction((db) =>
      db.run("INSERT INTO failures VALUES (?, 'pay', 5, ?, ?, 'one', 0)", object, now, now),
    );
  const failed = () => failures(database).map(({ object }) => object);
  // It goes out after the level.
  works.update("u1", (work) => reserved(work, { minutes: 1, costMicroUsd: 1 }));
  expect(failed()).toEqual(objects);
  works.update("u1", (work) => canceled(work, cause));
  expect(failed()).toEqual(objects.slice(1));
});
