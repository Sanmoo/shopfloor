import { controlledClock } from "@factory/shared/controlled-clock";
import { memoryDatabase } from "@factory/shared/sqlite";
import { expect, test, type TestContext } from "vitest";
import { answersIn, changesIn, steps } from "../../src/adapters/records.ts";

const change = {
  asked: { definition: "acme/factory-definition@1", target: "app", ticketSlug: "42", footer: "" },
  repository: "acme/app",
  base: "main",
  branch: "factory/42-9f3a1c2e",
  openPullRequestAs: "draft",
  environment: { from: "target" },
  identity: null,
  startCommit: null,
  versions: [],
  loose: [],
  occurrences: [],
  sandboxes: [],
  left: [],
  looks: [],
  episodes: [],
  debts: [],
  overRuns: [],
  endedAt: null,
} as const;

function databaseFor(t: TestContext) {
  const memory = memoryDatabase(steps);
  const database = memory.open();
  t.onTestFinished(() => {
    database.close();
    memory.discard();
  });
  return database;
}

test("the database itself refuses the same branch twice in a repository", (t) => {
  const database = databaseFor(t);
  const changes = changesIn(database, controlledClock("2026-12-26T10:00:00.000Z"));
  changes.create("9f3a1c2e-1", change);

  const twin = { ...change, repository: "acme/App" };
  expect(() => changes.create("9f3a1c2e-2", twin)).toThrow("UNIQUE");
  expect(changes.find("9f3a1c2e-2")).toBeUndefined();
});

test("the last Declaration is of the attempt or of one before it, in the same occurrence", (t) => {
  const answers = answersIn(databaseFor(t));
  const activity = { unit: "9f3a1c2e-1", run: "r1", position: "0", attempt: 2 };
  expect(answers.lastDeclaredIn(activity)).toBeUndefined();
  answers.keepDeclared({ ...activity, attempt: 1, request: 11 }, "of the attempt before");
  answers.keepDeclared({ ...activity, attempt: 3, request: 12 }, "of a later attempt");
  answers.keepDeclared({ ...activity, position: "1", request: 13 }, "of another occurrence");
  answers.keepDeclared({ ...activity, run: "r2", request: 14 }, "of another run");
  answers.keepDeclared({ ...activity, unit: "0b1c2d3e-2", request: 15 }, "of another unit");
  expect(answers.lastDeclaredIn(activity)).toBe("of the attempt before");

  answers.keepDeclared({ ...activity, request: 10 }, "of the last request");
  answers.keepDeclared({ ...activity, request: 9 }, "of an earlier request");
  expect(answers.lastDeclaredIn(activity)).toBe("of the last request");
});

test("the answer of a preparation, of a delivery or of a preservation is kept with the change, or neither is", (t) => {
  const database = databaseFor(t);
  const changes = changesIn(database, controlledClock("2026-12-26T10:00:00.000Z"));
  const answers = answersIn(database);
  const unit = "9f3a1c2e-1";
  const request = { unit, run: "r1", position: "0", attempt: 1, sandbox: "S1" };
  const ready = { kind: "ready", checkouts: [], change: null, recovery: [] } as const;
  const startAt = (startCommit: string) =>
    changes.update(unit, (current) => ({ ...current, startCommit }), { request, ready });
  changes.create(unit, change);

  startAt("a1");
  expect(answers.readyIn(request)).toEqual(ready);
  expect(answers.readyIn({ ...request, sandbox: "S2" })).toBeUndefined();
  expect(() => startAt("a2")).toThrow("UNIQUE");
  expect(changes.find(unit)).toMatchObject({ startCommit: "a1" });

  const delivery = { unit, run: "r1", position: "0", attempt: 1, delivery: 1 };
  const inspected = { kind: "correctable", reasons: [{ code: "x", text: "y" }] } as const;
  const judge = () => changes.update(unit, (current) => current, { request: delivery, inspected });
  judge();
  expect(answers.inspectedIn(delivery)).toEqual(inspected);
  expect(answers.inspectedIn({ ...delivery, delivery: 2 })).toBeUndefined();
  expect(answers.inspectedIn({ ...delivery, attempt: 2 })).toBeUndefined();
  expect(judge).toThrow("UNIQUE");

  const asked = { unit, run: "r1", position: "0", attempt: 1, cessation: 1 };
  const save = (isOwed: boolean, cessation: number) =>
    changes.update(
      unit,
      (current) => ({
        ...current,
        debts: isOwed ? [{ sandbox: "S1", act: "release" }] : [],
      }),
      { request: { ...asked, cessation }, outcome: "preserved" },
    );
  const owing = () => database.read.one("SELECT is_owing FROM changes")!["is_owing"];
  expect(owing()).toBe(0);
  save(true, 1);
  expect(answers.preservedIn(asked)).toBe("preserved");
  expect(answers.preservedIn({ ...asked, cessation: 2 })).toBeUndefined();
  expect(owing()).toBe(1);
  expect(() => save(false, 1)).toThrow("UNIQUE");
  expect(owing()).toBe(1);
  // One that cannot be read owes nothing that anybody can pay.
  changes.create("0b1c2d3e-2", {
    ...change,
    branch: "factory/43",
    debts: [{ sandbox: "S2", act: "release" }],
  });
  database.transaction((db) => db.run("UPDATE changes SET document = 'x' WHERE id = '0b1c2d3e-2'"));
  expect(changes.owing()).toEqual([{ unit, change: changes.find(unit) }]);
  save(false, 2);
  expect(owing()).toBe(0);
  expect(changes.owing()).toEqual([]);

  const call = { unit, run: "r1", position: "0", attempt: 1, call: "i1/1" };
  const told = { kind: "answered", text: "x" } as const;
  changes.update(unit, (current) => current, { request: call, told });
  expect(answers.toldIn(call)).toEqual(told);
  expect(answers.toldIn({ ...call, call: "i1/2" })).toBeUndefined();
});
