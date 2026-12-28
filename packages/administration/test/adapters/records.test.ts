import { memoryDatabase } from "@factory/shared/sqlite";
import { expect, test, vi, type TestContext } from "vitest";
import { recordsIn, steps } from "../../src/adapters/records.ts";

const at = "2026-12-24T10:00:00.000Z";

function open(t: TestContext) {
  const memory = memoryDatabase(steps);
  const database = memory.open();
  t.onTestFinished(() => {
    database.close();
    memory.discard();
  });
  const transaction = vi.spyOn(database, "transaction");
  return {
    ...recordsIn(database, ["execution", "resources"], () => Temporal.Instant.from(at)),
    database,
    read: database.read,
    transaction,
  };
}

test("a revision enters together with the number of the change and the receipt", (t) => {
  const { configurations, read, transaction } = open(t);
  const revision = { number: 1, at, author: "ops", document: "{}" };
  configurations.create(
    { aggregate: revision, answer: { kind: "applied" }, records: [{ kind: "change" }] },
    { id: "1-1", at, author: "ops", act: "apply", input: {} },
  );

  expect(transaction).toHaveBeenCalledTimes(1);
  expect(read.all("SELECT * FROM revisions")).toEqual([revision]);
  expect(read.one("SELECT change FROM control")).toEqual({ change: 1 });
  expect(read.all("SELECT id, answer FROM receipts")).toEqual([
    { id: "1-1", answer: '{"kind":"applied"}' },
  ]);
});

test("the control changes together with the number of the change", (t) => {
  const { controls, read, transaction } = open(t);
  const control = {
    stop: "stopping",
    stopChange: 7,
    stoppingAt: "2026-12-24T22:00:00.000Z",
    confirmedAt: "2026-12-24T22:00:16.000Z",
    startedAt: at,
    epoch: 2,
  } as const;
  controls.update(() => ({
    aggregate: control,
    answer: { kind: "stopping" },
    records: [{ kind: "change" }],
  }));

  expect(transaction).toHaveBeenCalledTimes(1);
  expect(controls.find()).toEqual(control);
  expect(read.one("SELECT change FROM control")).toEqual({ change: 1 });
});

test("a change renews the notice of every participant, and a stop that ends forgets what failed in it", (t) => {
  const { controls, database, read } = open(t);
  const failed = [
    ["changes/execution", "announce"],
    ["changes/resources", "announce"],
    ["stop", "confirm"],
  ];
  const later = "2026-12-24T10:15:00.000Z";
  database.transaction((db) => {
    const sql = "INSERT INTO failures VALUES (?, ?, 5, ?, ?, 'broken', 0)";
    for (const [object = "", operation = ""] of failed) db.run(sql, object, operation, at, later);
  });
  controls.update((current) => ({
    aggregate: current,
    answer: { kind: "done" },
    records: [{ kind: "change" }, { kind: "forget", object: "stop" }],
  }));

  expect(read.all("SELECT object, times, next_at FROM failures")).toEqual([
    { object: "changes/execution", times: 0, next_at: at },
    { object: "changes/resources", times: 0, next_at: at },
  ]);
});
