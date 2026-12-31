import { controlledClock } from "@factory/shared/controlled-clock";
import { memoryDatabase } from "@factory/shared/sqlite";
import { failures } from "@factory/shared/work-loop";
import { expect, test, type TestContext } from "vitest";
import { steps, ticketsIn } from "../../src/adapters/records.ts";
import { worksIn } from "../../src/adapters/works.ts";
import { newTicket, unitEnded } from "../../src/domain/ticket/ticket.ts";
import { born, canceled, ended, runAsked } from "../../src/domain/work/work.ts";
import { openUnit } from "../open-unit.ts";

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
  return { database, works: worksIn(database, clock), tickets: ticketsIn(database, clock) };
}

test("a cycle of a ticket has one Work, also with another unit", (t) => {
  const { works } = recordsFor(t);
  works.create("u1", born("41", 1));
  expect(() => works.create("u1", born("42", 1))).toThrow("UNIQUE");
  expect(() => works.create("u2", born("41", 1))).toThrow("UNIQUE");
  works.create("u2", born("41", 2));
  expect(works.going()).toEqual(["u1", "u2"]);
  expect(works.find("u3")).toBeUndefined();
});

test("a record that was cut, or that lost what it had, is damaged, and is not taken for one that ended", (t) => {
  const { works, database } = recordsFor(t);
  works.create("u1", born("41", 1));
  for (const document of ["!", "{}"]) {
    database.transaction((db) => db.run("UPDATE works SET document = ?", document));
    expect(works.find("u1")).toBe("damaged");
    expect(() => works.update("u1", (work) => canceled(work, cause))).toThrow("cannot be read");
    expect(works.going()).toEqual(["u1"]);
  }
});

test("a level that Execution does not know yet is found in the column", (t) => {
  const { works, database } = recordsFor(t);
  works.create("u1", born("41", 1));
  const owes = () => database.read.one("SELECT status, owes FROM works");
  works.update("u1", (work) => runAsked(work, "r1"));
  expect(owes()).toEqual({ status: "active", owes: 0 });
  works.update("u1", (work) => canceled(work, cause));
  expect(owes()).toEqual({ status: "ending", owes: 1 });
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
  works.create("u1", born("41", 1));
  for (const object of ["ticket/41", "work/u1", "work/u2"])
    database.transaction((db) =>
      db.run("INSERT INTO failures VALUES (?, 'plan', 1, ?, ?, 'one', 0)", object, now, now),
    );
  const failed = () => failures(database).map(({ object }) => object);

  works.update("u1", (work) => canceled(work, cause));
  tickets.update("41", (current) => ({ ...current, hadToClose: true }));
  expect(failed()).toHaveLength(3);
  works.update("u1", ended);
  expect(failed()).toEqual(["ticket/41", "work/u2"]);
  expect(works.going()).toEqual([]);
  tickets.update("41", unitEnded);
  expect(failed()).toEqual(["work/u2"]);
  // The Work of a unit that ended is not to be born again.
  expect(works.toBeBorn()).toEqual([]);
});
