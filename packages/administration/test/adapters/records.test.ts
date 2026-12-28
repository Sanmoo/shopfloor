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
  return { ...recordsIn(database), read: database.read, transaction };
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
  const control = { stop: "stopping", startedAt: at, epoch: 2 } as const;
  controls.update(() => ({
    aggregate: control,
    answer: { kind: "stopping" },
    records: [{ kind: "change" }],
  }));

  expect(transaction).toHaveBeenCalledTimes(1);
  expect(controls.find()).toEqual(control);
  expect(read.one("SELECT change FROM control")).toEqual({ change: 1 });
});
